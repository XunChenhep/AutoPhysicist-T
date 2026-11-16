// Service facade of the lightweight flow (implementation plan M5): the operations the routes dispatch,
// composed from the task records (tasks.ts), the runner (runner.ts), the model channel and hand-over
// (handoff.ts) and the PDF queue (render/queue.ts). Every read is pure; every operation that may call a
// model goes through the engine's single advance entry; nothing here decides scientific content. A
// refused operation changes nothing (every value of a request is checked before anything is saved,
// and every problem is reported in one rejection); a background failure outside the engine is written
// to the task's activity record and shown in its view (errors.ts).
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ModelConfig } from "../../types.js";
import { readModelPrices, type DeclaredPrice } from "../budget.js";
import { combinedProblem, rejectUnloggedOperation, type OperationRejection } from "../checkRegistry.js";
import type { DeliveryRecord } from "../commit.js";
import { discardTaskRuntime, readControl, taskRuntime } from "../control.js";
import { registerExternalEdits, type CheckOutcome, type EditInput } from "../edits.js";
import { runSettingsProblems, type EngineOptions, type ExitInput, type OperationResult, type RedoOperationResult, type RunSettingsInput } from "../engine.js";
import { RunLog } from "../events.js";
import { checkTaskIdentity, LIGHTWEIGHT_FLOW_ID } from "../identity.js";
import { taskArchive, type TaskArchive } from "../exports.js";
import { RESCUE_POLICY, RESCUE_POLICY_PATH } from "../technicalRescueRecords.js";
import { reproductionBundle, type ReproductionBundle } from "../reproductionBundle.js";
import { createLinkedRun, LinkReadFailure, planLinkedRun, previewOf, recoverLinkStaging, type LinkSettingsInput } from "../linkedRun.js";
import { syncLocalConclusion } from "../localConclusion.js";
import type { LocalConclusionTrigger } from "../localConclusionIndex.js";
import { compileWithXelatex, sweepCompileScratch, type TexCompiler } from "../render/compile.js";
import { manuscriptSourceBundle, type SourceBundle } from "../render/manuscript/sourceBundle.js";
import { manuscriptPdfDirectory, PdfQueue, presentationDirectory, readManuscriptPdfStatus, readPdfStatus, type PdfAttempt, type PdfKind, type PdfStageStatus } from "../render/queue.js";
import { pendingRedo } from "../redoHistory.js";
import { isManuscriptStage, registeredManuscript } from "../researchRecords.js";
import { RUNTIME_DEFAULTS, runtimeDefaults } from "../runtimeDefaults.js";
import { isStageId, LIGHTWEIGHT_STAGES, stageDirectory, stageLabel, type StageId } from "../stages.js";
import { FileRunStore, StorageIoError, type StoreOptions } from "../store.js";
import { checkToolEntries, DEFAULT_TOOL_LIMITS, TOOL_NAMES } from "../toolRequests.js";
import { SOURCE_TOOL_DEFAULTS } from "../tools/spacing.js";
import { checkedResult, programStopGraceMs, userControlAbort, type ToolExecutor, type ToolOperation, type ToolResult } from "../toolRounds.js";
import { generateRecordsSummary } from "../recordsSummary.js";
import { EXEC_ID_PATTERN, EXECUTIONS_DIRECTORY, executionPaths, type ExecutionRecord, type PythonTools } from "../tools/python.js";
import type { RuntimeModelSource } from "../transport.js";
import { TECHNICAL_PAUSE_EXITS, type OperationOrigin, type PauseExitId } from "../types.js";
import { readFileRegistry } from "../userFiles.js";
import { ServiceErrorLog, errorText } from "./errors.js";
import { chatTurn, FREE_TEXT_HINT, ModelChannel, requestPackageJson, type CallTimer } from "./handoff.js";
import { assertPlainTaskRoot, isTaskId, lightweightPaths, TaskNotFound, type LightweightPaths } from "./paths.js";
import { recycleTaskDirectory } from "./recycle.js";
import { EngineRegistry, LightweightRunner, type StartedOperation } from "./runner.js";
import {
  authorProblem, LightweightTasks, TIMERS_DIRECTORY, USER_TOOLS_OUTPUT_DIRECTORY, USER_TOOLS_PATH, type AuthorProfile, type CreateTaskInput, type InputProblem, type UploadInput, type UserToolRecord,
} from "./tasks.js";

/** A write to a task of another flow: nothing is written (charter 1.1; the engine's identity_mismatch). */
export class ForeignFlowTask extends Error {
  constructor(readonly taskId: string) { super(`Task ${taskId} belongs to another flow; this service does not change it.`); this.name = "ForeignFlowTask"; }
}

/**
 * A write failed after other parts of the same request were already saved (the parts are separate
 * files): the answer names what was saved and what was not, instead of claiming nothing changed.
 */
export class PartialSaveError extends Error {
  constructor(readonly saved: string[], readonly notSaved: string[], cause: unknown) {
    // A cause that ends its own sentence (the settings store's message does) is not given a second full stop.
    super(`${errorText(cause).replace(/\.+$/, "")}. Saved before the failure: ${saved.join(", ")}; not saved: ${notSaved.join(", ")}. Send the values that were not saved again`, { cause });
    this.name = "PartialSaveError";
  }
}

/**
 * The default authors for new tasks could not be written (PUT /author-defaults, UI-16). No task exists in
 * this request, so the settings store's own message (written for a project's Save Authors: "saved for this
 * project") is not repeated; the innermost cause is given instead.
 */
export class DefaultAuthorsNotSaved extends Error {
  constructor(cause: unknown) {
    let inner: unknown = cause;
    while (inner instanceof Error && inner.cause !== undefined && inner.cause !== inner) inner = inner.cause;
    super(`The default authors for new tasks could not be saved: ${errorText(inner).replace(/\.+$/, "")}. No task was created or changed; save them again`, { cause });
    this.name = "DefaultAuthorsNotSaved";
  }
}

/** Auto off could not be written to control.json; it holds in this process (no further Auto step), and a restart turns Auto off as well. */
export class AutoOffNotSaved extends Error {
  constructor(cause: unknown) {
    super(`Auto off could not be saved: ${errorText(cause)}. Auto is off in this process (no further Auto step is scheduled or run), `
      + "control.json still says Auto is on, and a restart turns Auto off as well; send Auto off again to save it", { cause });
    this.name = "AutoOffNotSaved";
  }
}

/**
 * A pause or stop took effect in this process (the engine's in-memory request holds: nothing more is sent;
 * a stop also ends the call in flight, and Auto is off in this process) but control.json could not be
 * written: the answer says what holds and what was not saved, instead of saying the operation failed.
 */
export class ControlNotSaved extends Error {
  constructor(readonly control: "pause" | "stop", cause: unknown) {
    super(control === "stop"
      ? `Stop took effect in this process but could not be saved: ${errorText(cause)}. The run waits for the user, a call in flight was stopped and Auto is off in this process `
        + "(no further Auto step is scheduled or run); control.json still says the run is not stopped and keeps its Auto setting, and a restart turns Auto off as well; send Stop again to save it"
      : `Pause took effect in this process but could not be saved: ${errorText(cause)}. Nothing more is sent in this process until the run is resumed; `
        + "control.json still says the run is not paused; send Pause again to save it", { cause });
    this.name = "ControlNotSaved";
  }
}

/**
 * A user tool request that was executed, whose record could not be written (M7; the M5 known limitation
 * of a generic "the operation did not complete"): the answer names the tool's outcome and the files it
 * kept, and that it is not listed among the task's tool operations. Sending the request again runs the
 * tool again.
 */
export class UserToolRecordNotSaved extends Error {
  constructor(readonly operation: UserToolRecord, cause: unknown) {
    const files = operation.files?.length ? ` The files it produced are kept: ${operation.files.join(", ")}.` : "";
    super(`The ${operation.tool} request was executed (${operation.status}: ${operation.summary.replace(/\.+$/, "")}).${files} Its record could not be saved in ${USER_TOOLS_PATH}: `
      + `${errorText(cause).replace(/\.+$/, "")}. It is therefore not listed under the task's tool operations; sending the same request again runs the tool again`, { cause });
    this.name = "UserToolRecordNotSaved";
  }
}

/** Where legacy task ids of a batch archive go (the metadata overlay of index.ts), when the flag is on. */
export interface LegacyArchive { archive(sessionIds: string[]): Promise<{ archived: string[]; notArchived: { id: string; reason: string }[] }> }

export interface LightweightServiceOptions {
  /** Shared settings and historical tasks; task creation uses output/runs when applicationRoot is supplied. */
  appDataRoot: string;
  /** Trusted application directory. Explicit in production; omitted by standalone historical-root callers. */
  applicationRoot?: string;
  /** Enables first-project preparation during startup and checks the host's historical workspace. */
  hasHistoricalProjects?: () => Promise<boolean>;
  /** The runtime model registry (storage.loadModelsForRuntime); absent: every task uses the manual channel. */
  models?: RuntimeModelSource | readonly ModelConfig[];
  fetch?: typeof fetch;
  env?: NodeJS.ProcessEnv;
  /** Configured authors, or null when unconfigured; copied into new task snapshots only. */
  readDefaultAuthors?: () => Promise<readonly unknown[] | null>;
  /**
   * Saves the default authors (v4AuthorDefaults.save; M6): PUT author-defaults, and an explicit save of a
   * task's authors, as the original Save Authors did (FP-AU04). Absent: defaults are only read.
   */
  saveDefaultAuthors?: (authors: AuthorProfile[]) => Promise<void>;
  /** The Python the settings detected (cached runtime information). */
  detectPython?: () => Promise<string | null>;
  /** Tool executor for model tool rounds and user tool requests: the source tools (M7, tools/sources.ts) and program execution (M11a, tools/python.ts), joined by mount.ts. */
  tools?: ToolExecutor;
  /**
   * M11a: program execution, for the timer and the +30m/+1h extension of a run in flight (the same instance the executor above uses);
   * M11a review (chunk 4): and, at the startup scan, the reconciliation of the runs a stopped process left (reconcileLeftRuns);
   * F1 (flow 1.5.0): and, after a save of the execution configuration, the listing of the interpreter's installed packages (recordEnvironment).
   */
  programs?: Pick<PythonTools, "extend" | "running"> & Partial<Pick<PythonTools, "reconcileLeftRuns" | "recordEnvironment">>;
  /** M11a: the records summary generator given to every engine (default recordsSummary.ts; null: none, for tests of its absence). */
  recordsSummary?: EngineOptions["recordsSummary"] | null;
  /** The total time of one user tool request (default SOURCE_TOOL_DEFAULTS.userRequestLimitMs; tests shorten it). */
  userToolLimitMs?: number;
  compiler?: TexCompiler;
  pdfTimeoutMs?: number;
  /** M13a B3: the time limit of a manuscript PDF's compile (default MANUSCRIPT_COMPILE_TIMEOUT_MS, 300 s; tests shorten it). */
  manuscriptPdfTimeoutMs?: number;
  /** Engine options for every task (tests: short retry delays, clock, store injection, build). */
  engine?: Pick<EngineOptions, "runtime" | "stopGraceMs" | "clock" | "store" | "build" | "toolLimits" | "offeredTools">;
  /** Store options of service writes and of the PDF queue (tests inject failures and crashes). */
  store?: StoreOptions;
  pdfStore?: StoreOptions;
  callTimeoutMs?: number;
  transportLimits?: { requestBytes?: number; httpJsonBytes?: number; responseBytes?: number };
  clock?: () => Date;
  legacy?: LegacyArchive;
  recycleDirectory?: (root: string) => Promise<void>;
  /** At start, remove compile scratch directories left by a stopped process (index.ts: the system temporary directory, 24 h). */
  compileScratchSweep?: { directory: string; maxAgeMs: number } | null;
  /** The service log for a background failure no task record could hold (default: standard error; tests silence or read it). */
  serviceLog?: (line: string) => void;
}

export type Answer<T> = { ok: true; value: T; status?: number } | { ok: false; status: number; body: Record<string, unknown> };

const rejected = (rejection: OperationRejection, extra: Record<string, unknown> = {}): Answer<never> =>
  ({ ok: false, status: rejection.httpStatus, body: { error: rejection.message, rejection, ...extra } });
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const hasRejection = <T>(value: T | { rejection: OperationRejection }): value is { rejection: OperationRejection } => isRecord(value) && "rejection" in value;
const shown = (value: unknown) => JSON.stringify(value) ?? "(missing)";
// Append only (the blind harness's declare-limit sends {modelLimits} alone; design M12a section 4, risk 9): M12a part B2 adds the cost and
// time budgets, their writing reserves and the declared model prices.
const RUN_CONFIG_FIELDS = ["roundCap", "writingReserveRequests", "requestLimit", "modelId", "reviewerModelId", "modelLimits",
  "costLimit", "timeLimitMs", "writingReserveCost", "writingReserveTimeMs", "modelPrices"] as const;
/** The run-config fields kept in control.json (engine.ts setRunSettings checks and writes them in one change). */
const RUN_SETTINGS_FIELDS = ["roundCap", "writingReserveRequests", "requestLimit", "modelId", "costLimit", "timeLimitMs", "writingReserveCost", "writingReserveTimeMs"] as const;
/** The budget values exit adjust_budget takes (engine.ts ExitInput; M12a part B, decision D15). */
const EXIT_BUDGET_FIELDS = ["requestLimit", "costLimit", "timeLimitMs", "writingReserveRequests", "writingReserveCost", "writingReserveTimeMs"] as const;
/** app-data/lightweight/model-limits-history.jsonl: every change of the declared limits, with the task it was made through. */
export const MODEL_LIMITS_HISTORY = "model-limits-history.jsonl";
/** app-data/lightweight/model-prices-history.jsonl (M12a part B2, decision D13): every change of the declared prices, with the task it was made through. */
export const MODEL_PRICES_HISTORY = "model-prices-history.jsonl";
/** The last stage of the flow (Final Report): after its delivery no request is prepared (M13a part A, decision D6: registerLocalChanges). */
const FINAL_REPORT: StageId = LIGHTWEIGHT_STAGES[LIGHTWEIGHT_STAGES.length - 1].id;

/**
 * The declared-price changes of a run-config request (modelPrices): the currency given, if any, and each model's price or null to remove it;
 * checkedCurrency is the declared currency the request was checked against (review ruling F3: checked again when it is saved).
 */
interface ModelPriceChanges { currency?: string; models: Record<string, DeclaredPrice | null>; checkedCurrency: string | null }
/**
 * model-prices.json as a change reads it (review ruling F2): absent (or empty), its content, or bytes that cannot be parsed as the
 * declaration (not JSON, not a JSON object, a models value that is not an object, or, review ruling G3, prices listed with no currency
 * named: budget.ts parseModelPrices declares none of them), with the reason. A failure to read is a storage error.
 */
type PricesFile = { state: "absent" } | { state: "read"; value: Record<string, unknown> } | { state: "unparseable"; bytes: Buffer; reason: string };
const declaredCurrency = (file: PricesFile | null): string | null =>
  file?.state === "read" && typeof file.value.currency === "string" && file.value.currency.trim() ? file.value.currency.trim() : null;

export class LightweightService {
  readonly paths: LightweightPaths;
  readonly tasks: LightweightTasks;
  readonly channel: ModelChannel;
  readonly pdf: PdfQueue;
  readonly engines: EngineRegistry;
  readonly runner: LightweightRunner;
  /** Background failures outside the engine: in each task's activity record and its view. */
  readonly serviceErrors: ServiceErrorLog;
  private started = false;
  private readonly recycling = new Set<string>();
  private readonly taskWrites = new Map<string, number>();
  /** Read-modify-write of the global model-limits.json, one after another in this process. */
  private modelLimitWrites: Promise<unknown> = Promise.resolve();
  /** Read-modify-write of the global model-prices.json, one after another in this process (M12a part B2). */
  private modelPriceWrites: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: LightweightServiceOptions) {
    this.paths = lightweightPaths(options.appDataRoot, options.applicationRoot);
    this.serviceErrors = new ServiceErrorLog({ clock: options.clock, store: options.store, log: options.serviceLog });
    this.channel = new ModelChannel({ models: options.models, fetch: options.fetch, env: options.env, callTimeoutMs: options.callTimeoutMs, clock: options.clock,
      store: options.store, limits: options.transportLimits });
    this.pdf = new PdfQueue({ compiler: options.compiler ?? compileWithXelatex, timeoutMs: options.pdfTimeoutMs, manuscriptTimeoutMs: options.manuscriptPdfTimeoutMs,
      clock: options.clock, store: options.pdfStore,
      onError: (taskRoot, stageId, error) => this.report(path.basename(taskRoot), taskRoot, "PDF job", error, stageId),
      // M13a B3 (decision D6): a manuscript PDF built after the Final Report first registers changes made outside the application.
      beforeManuscript: async (taskRoot, stageId) => {
        const taskId = path.basename(taskRoot);
        try { await this.registerLocalChanges(taskId); }
        catch (error) { await this.report(taskId, taskRoot, "manuscript PDF (registering changes made outside the application)", error, stageId); }
      },
      // M13a part D (design R15; decision D25): the end of a PDF job (a delivery's compile, a retry, a regenerate, an edit's) may change
      // the facts of the local part of the Final Report; the last job of the task writes it (the static rule).
      onAttemptEnd: taskRoot => this.syncLocalConclusion(path.basename(taskRoot), taskRoot, "pdf") });
    this.tasks = new LightweightTasks(this.paths.tasks, { fallbackRoots: [this.paths.legacyTasks], clock: options.clock, store: options.store, readDefaultAuthors: options.readDefaultAuthors, detectPython: options.detectPython,
      runningPrograms: root => options.programs?.running(root) ?? [],
      isCallRunning: (root, callId) => this.channel.isRunning(root, callId), recentErrors: taskId => this.serviceErrors.forTask(taskId),
      isAutoHeld: taskId => this.runner.isAutoHeld(taskId),
      pdfJob: (root, stageId, kind) => this.pdf.pending(root, stageId, kind),
      // M13a part D: whether the queue holds a job of the task (the view says why the local part waits).
      pdfBusy: root => this.pdf.busyWith(root),
      // M12a part B2: the declared prices the usage view computes the cost by (the file the engines read), and the limits of the channel.
      modelPrices: () => readModelPrices(this.paths.modelPrices), channelLimits: () => this.channel.limits(),
      // Review ruling F1: the view judges the reserve with the release stages the engines use (an engine runtime override included).
      reserveReleaseStages: runtimeDefaults(options.engine?.runtime).budget.reserveReleaseStages });
    this.engines = new EngineRegistry((_taskId, root) => ({
      ...options.engine,
      providerFor: modelId => this.channel.providerFor(root, modelId),
      modelLimits: this.paths.modelLimits,
      // M12a part B2 (decisions D13, D14): the declared model prices, read before every request (an edit applies to the next one).
      modelPrices: this.paths.modelPrices,
      tools: options.tools,
      // M11a: the records summary of the requests of the review, synthesis, manuscript and final report stages.
      ...(options.recordsSummary === null ? {} : { recordsSummary: options.recordsSummary ?? generateRecordsSummary }),
      // Called while an operation runs, when the runner below exists.
      hooks: { operationStarted: () => this.runner.operationStarted() },
    }));
    this.runner = new LightweightRunner({ engines: this.engines, afterOperation: (taskId, root) => this.afterOperation(taskId, root),
      report: (taskId, root, label, error) => this.report(taskId, root, label, error) });
  }

  /**
   * After every operation of the runner: the PDFs of new deliveries are queued, then (M13a part D, design Part D) the local part of the
   * Final Report is synced. Implementation decision N1: the design lists the sync before the queueing; it comes after it, so that the
   * static rule sees the jobs just queued (the Final Report's own reading version above all) and the local part is written by the last
   * job's end, never once with "pending" and again a moment later (decision D25's reason for the rule).
   */
  private async afterOperation(taskId: string, root: string): Promise<void> {
    try { await this.pdf.enqueueDelivered(root); }
    finally { await this.syncLocalConclusion(taskId, root, "operation"); }
  }

  /**
   * M13a part D (design R14, R15; decisions D6, D25): the local part of the Final Report (localConclusion.ts). Only for a task of this flow
   * whose Final Report is delivered (or inherited); while the PDF queue holds a job of the task nothing is done (its last job's end calls
   * this again). Changes made outside the application are registered first (registerLocalChanges, decision D6; part of the gate: when the
   * registration fails nothing is written, implementation decision N3); when that registered one, the delivery scan runs again, so a
   * changed manuscript file gets its manuscript PDF compiled (render/queue.ts scanManuscript, part B J17) before the local part is written
   * (implementation decision N2). Every failure is reported (activity and view); nothing pauses and the run state is not written. Never throws.
   */
  private async syncLocalConclusion(taskId: string, root: string, trigger: LocalConclusionTrigger): Promise<void> {
    try {
      const busy = () => this.pdf.busyWith(root);
      if (busy() || !await this.tasks.ownFlow(taskId)) return;
      const state = await this.tasks.store(taskId).readState().catch(() => null);
      // Before the Final Report nothing is due (a state that cannot be read goes on, so the sync reports it).
      if (state && !state.position.delivered.includes(FINAL_REPORT) && !(state.position.inherited ?? []).includes(FINAL_REPORT)) return;
      // The registration is part of the gate (design Part D): when it fails nothing is written now, so no version leaves out a change that
      // is only waiting to be registered; the next local action (or the restart's scan) registers it and writes the version.
      let registered: CheckOutcome | null;
      try { registered = await this.registerLocalChanges(taskId); }
      catch (error) { await this.report(taskId, root, "local part of the Final Report (registering changes made outside the application; nothing was written)", error); return; }
      if (registered && (registered.external.length || registered.completed.length)) await this.pdf.enqueueDelivered(root);
      await syncLocalConclusion(root, { now: this.tasks.now(), trigger, pdfBusy: busy, store: this.options.store, build: this.options.engine?.build });
    // Reported without a stage: a stage's failure is shown as its PDF's latest error in the view (tasks.ts pdfView).
    } catch (error) { await this.report(taskId, root, "local part of the Final Report", error); }
  }

  private async report(taskId: string, root: string, label: string, error: unknown, stageId: string | null = null): Promise<void> {
    await this.serviceErrors.report({ taskId, root, label, error, stageId });
  }

  /**
   * Startup scan: every task is opened with restart recovery (Auto off, a manual wait kept, a call sent
   * without an answer becomes an unknown outcome), a delivery record written while the position was not
   * yet updated is applied without calling a model, the deadline records of calls the stopped process
   * had in flight are closed, and pending PDFs are compiled again. Nothing is sent. Each step of a
   * task is attempted on its own: a step that fails is reported in the task's activity record and view
   * (a deadline record that cannot be closed never keeps the task's PDFs from resuming). A linked-run staging directory
   * that cannot be removed is reported in the service log and left for the next start (M10a review, batch 2). M11a review
   * (chunk 4): the program runs the stopped process left without an end that no engine operation reconciles (a user's run;
   * a model's run whose operation result was already saved) are reconciled with their records, process and output
   * (tools/python.ts reconcileLeftRuns), and a user's run gets the user tool record the stopped process could not write.
   */
  async start(): Promise<{ tasks: number; applied: string[]; scratchRemoved: string[]; linkStaging: { completed: string[]; rolledBack: string[]; left: { name: string; error: string }[] } }> {
    this.started = true;
    this.tasks.assertRoots();
    await fs.mkdir(this.paths.tasks, { recursive: true });
    // M10a part B: a linked run whose creation was interrupted is completed (its intent completed) or rolled back, before the scan.
    // M10a review, batch 2: a staging directory that cannot be removed now is left for the next start and reported in the
    // service log (no task holds it); it never keeps the service from starting.
    const linkStaging = await recoverLinkStaging(this.paths.tasks, this.options.store)
      .catch((error: unknown) => ({ completed: [] as string[], rolledBack: [] as string[], left: [{ name: "the linked-run staging directories", error: errorText(error) }] }));
    for (const item of linkStaging.left)
      await this.serviceErrors.report({ taskId: null, root: null, label: "startup scan (a linked-run staging directory)",
        error: `${item.name} could not be removed (${item.error}); it is left for the next start` });
    const sweep = this.options.compileScratchSweep;
    const scratchRemoved = sweep ? await sweepCompileScratch(sweep.directory, sweep.maxAgeMs).catch(() => [] as string[]) : [];
    const applied: string[] = [];
    for (const taskId of await this.tasks.ids()) {
      // A corrupt or ambiguous individual entry must not prevent recovery of unrelated healthy
      // tasks. Discovery never selects a duplicate copy; resolving that id below still refuses it.
      // A corrupt shared root remains a whole-scan failure because discovery itself is unsafe.
      this.tasks.assertRoots();
      let root: string;
      try { root = this.tasks.root(taskId); }
      catch (error) {
        await this.serviceErrors.report({ taskId, root: null, label: "startup scan (resolving the task directory)", error });
        continue;
      }
      // Historical locations remain available to pure reads, but opening the new deployment must
      // not recover engines, close timers, recompile PDFs or rewrite any historical task in place.
      if (path.dirname(root) !== path.resolve(this.paths.tasks)) continue;
      const step = (label: string, action: () => Promise<void>) => action().catch(error => this.report(taskId, root, `startup scan (${label})`, error));
      await step("opening the task and applying a saved delivery", async () => {
        const engine = await this.engines.get(taskId, root);
        const before = await engine.getState();
        const after = (await engine.applySavedDelivery("driver")).view;
        if ((after.position?.delivered.length ?? 0) > (before.position?.delivered.length ?? 0)) applied.push(taskId);
      });
      await step("closing the deadline records of a stopped process", () => this.closeStoppedTimers(taskId));
      await step("reconciling the program runs a stopped process left", () => this.reconcileLeftPrograms(taskId, root));
      await step("resuming pending PDFs", () => this.pdf.enqueueDelivered(root));
      // M13a part D (design Part D): the local part of the Final Report, after the PDFs (a process stopped between the Final Report's commit
      // and its sync, or after a change made outside the application, writes it here; with a PDF queued, the last job's end does).
      await this.syncLocalConclusion(taskId, root, "startup");
    }
    if (this.options.hasHistoricalProjects) {
      await this.prepareFirstProject(this.options.hasHistoricalProjects).catch(error =>
        this.serviceErrors.report({ taskId: null, root: null, label: "preparing the initial project", error }));
    }
    return { tasks: (await this.tasks.ids()).length, applied, scratchRemoved, linkStaging };
  }

  /**
   * Deadline records still open at startup belong to calls of a stopped process (no call of this
   * process is in flight yet): they end as process_stopped. Every record is tried; the ones that could
   * not be written are named in one error (the view still shows them as not running).
   */
  private async closeStoppedTimers(taskId: string): Promise<void> {
    const store = this.tasks.store(taskId);
    const failed: string[] = [];
    for (const name of await store.list(TIMERS_DIRECTORY).catch(() => [] as string[])) {
      if (!/^call-[0-9a-f-]{36}\.json$/.test(name)) continue;
      const relative = `${TIMERS_DIRECTORY}/${name}`;
      const timer = await store.readOptionalJson<CallTimer>(relative).catch(() => null);
      if (!timer || timer.ended !== null) continue;
      await store.writeJson(relative, { ...timer, endedAt: this.tasks.now(), ended: "process_stopped" } satisfies CallTimer)
        .catch((error: unknown) => { failed.push(`${relative}: ${errorText(error)}`); });
    }
    if (failed.length) throw new Error(`Deadline records left open by a stopped process could not be closed: ${failed.join("; ")}`);
  }

  /**
   * M11a review (chunk 4; charter 9.3): the program runs a stopped process left without an end that no engine operation
   * reconciles are reconciled with their records (tools/python.ts reconcileLeftRuns: process, exit.json, output, produced
   * files registered as program output). A user's run gets the user tool record (service/user-tools.jsonl, its output in
   * service/user-tools/) that the stopped process never wrote, once: a record already written for its operation id is never
   * written again, and when user-tools.jsonl cannot be read no record is written (the runs are still reconciled). What could
   * not be done is thrown, so the startup scan reports it in the task's activity record; the next start tries again (a user
   * run reconciled now keeps reconciledAt, by which the next start writes the user tool record it still lacks). M11a review
   * (chunk 7, the user run's injection matrix): a user's run that had ended in the stopped process before its user tool record
   * was written (that process died while writing it, or could not write it) gets its record the same way, from its final record.
   */
  private async reconcileLeftPrograms(taskId: string, root: string): Promise<void> {
    const programs = this.options.programs;
    if (!programs?.reconcileLeftRuns) return;
    const store = this.tasks.store(taskId);
    const failed: string[] = [];
    let written: string | null;
    try { written = await store.exists(USER_TOOLS_PATH) ? await store.readText(USER_TOOLS_PATH) : ""; }
    catch (error) { written = null; failed.push(`${USER_TOOLS_PATH} could not be read (${errorText(error)}), so no user tool record was written for a reconciled run`); }
    const recorded = (execId: string) => written === null || written.includes(`"operationId":${JSON.stringify(execId)}`);
    const { runs, problems } = await programs.reconcileLeftRuns(root, execId => !recorded(execId));
    failed.push(...problems);
    for (const run of runs) {
      if (run.requestedBy !== "user" || recorded(run.execId)) continue;
      const { record, result } = run;
      const operation: UserToolRecord = { schemaVersion: 1, operationId: run.execId, at: record.registeredAt, origin: "user", tool: "python",
        params: { entrypoint: record.entrypoint, ...(record.args.length ? { args: record.args } : {}) }, executed: { tool: "python", entrypoint: record.entrypoint, args: record.args },
        notes: [run.reconciledNow || record.reconciledAt
          ? `Recorded at the startup scan of ${this.tasks.now()}: the backend stopped while this request was running, before its record was written; `
            + `the run was reconciled with its execution record (${executionPaths(run.execId).record}).`
          : `Recorded at the startup scan of ${this.tasks.now()}: the run had ended, but this record of the request had not been written (the backend could not write it, `
            + `or stopped before it did); its result is taken from its execution record (${executionPaths(run.execId).record}).`],
        status: result.outcome, summary: result.summary, ...(result.files ? { files: result.files } : {}), ...(result.limits ? { limits: result.limits } : {}) };
      try {
        if (result.output !== undefined) {
          const outputPath = `${USER_TOOLS_OUTPUT_DIRECTORY}/${run.execId}.output.txt`;
          await store.writeText(outputPath, result.output);
          operation.outputPath = outputPath;
          operation.outputBytes = Buffer.byteLength(result.output);
        }
        await this.tasks.recordUserTool(taskId, operation);
      } catch (error) { failed.push(`the user tool record of ${run.execId} could not be written (${errorText(error)})`); }
    }
    if (failed.length) throw new Error(`Program runs left by a stopped process: ${failed.join("; ")}; tried again at the next start`);
  }

  /** Shutdown: no new Auto step, the running compile aborted (its PDF resumes at the next start), deadline timers cleared. */
  dispose(): void {
    this.runner.dispose();
    this.pdf.dispose();
    this.channel.dispose();
  }

  /** Tests: waits for background operations and PDF compiles. */
  async idle(taskId?: string): Promise<void> {
    await this.runner.idle(taskId);
    await this.pdf.idle();
    await this.runner.idle(taskId);
  }

  /** Tests simulating a process restart: forgets the in-process runtime of every task (after dispose). */
  async forgetRuntime(): Promise<void> {
    for (const taskId of await this.tasks.ids()) discardTaskRuntime(this.tasks.root(taskId));
  }

  private async root(taskId: string): Promise<string> { return this.tasks.requireTask(taskId); }

  private async writable(taskId: string): Promise<string> {
    const root = await this.root(taskId);
    if (!await this.tasks.ownFlow(taskId)) throw new ForeignFlowTask(taskId);
    return root;
  }

  private engine(taskId: string, root: string) { return this.engines.get(taskId, root); }

  private async answer(taskId: string, started: StartedOperation): Promise<Answer<unknown>> {
    if (started.result?.rejection) return rejected(started.result.rejection, { view: await this.tasks.view(taskId) });
    const redo = (started.result as RedoOperationResult | null)?.redo;
    if (redo && redo.status !== "completed") return { ok: false, status: 500,
      body: { error: redo.detail, cause: "storage_io", redo, view: await this.tasks.view(taskId) } };
    if (started.error !== undefined)
      return { ok: false, status: 500, body: { error: `The operation failed in the service before it started a stage step: ${started.error}. It is recorded in the task's activity; nothing was sent.`,
        cause: "service_error", view: await this.tasks.view(taskId) } };
    return { ok: true, status: started.running ? 202 : 200, value: { started: started.running, view: await this.tasks.view(taskId) } };
  }

  private async result(taskId: string, result: OperationResult): Promise<Answer<unknown>> {
    if (result.rejection) return rejected(result.rejection, { view: await this.tasks.view(taskId) });
    return { ok: true, value: await this.tasks.view(taskId) };
  }

  // ---------------------------------------------------------------- tasks

  /** Startup-only seed. The marker survives recycling the starter project. */
  async prepareFirstProject(hasHistoricalProjects: () => Promise<boolean>): Promise<void> {
    const store = new FileRunStore(this.paths.root, this.options.store);
    const marker = "first-project.json";
    if (await store.exists(marker)) return;
    await store.withLock(async () => {
      if (await store.exists(marker)) return;
      let taskId: string | null = null;
      if (!(await this.tasks.ids()).length && !(await hasHistoricalProjects())) {
        const created = await this.tasks.create({ title: "New Project" });
        if ("problem" in created) throw new Error("The initial project defaults are invalid.");
        taskId = created.taskId;
      }
      await store.writeJson(marker, { schemaVersion: 1, taskId });
    });
  }

  list(includeArchived = false) { return this.tasks.list(includeArchived); }

  async view(taskId: string) { await this.root(taskId); return this.tasks.view(taskId); }

  async create(input: CreateTaskInput): Promise<Answer<unknown>> {
    const created = await this.tasks.create(isRecord(input) ? input : {});
    if ("problem" in created) {
      // No task exists yet, so nothing is recorded anywhere: the answer carries the rejection.
      return rejected(rejectUnloggedOperation("operation-input-invalid", "user", created.problem));
    }
    const root = this.tasks.root(created.taskId);
    await this.engine(created.taskId, root);
    return { ok: true, status: 201, value: await this.tasks.view(created.taskId) };
  }

  // ---------------------------------------------------------------- linked runs and checkpoints (M10a part B)

  /**
   * The preview of a linked run from a saved stage boundary of this task (GET; pure read of the origin): what is inherited,
   * the historical judgements and the limits found, the consumption so far and the new run's configuration. A boundary
   * that cannot be used is refused (409, operation-input-invalid) without any record in this task, which is only read.
   */
  async linkPreview(taskId: string, boundary: unknown): Promise<Answer<unknown>> {
    const root = await this.root(taskId);
    if (!await this.tasks.ownFlow(taskId)) throw new ForeignFlowTask(taskId);
    try {
      const planned = await planLinkedRun(root, { boundaryStageId: boundary }, { now: this.tasks.now(), busy: taskRuntime(root).leased, title: (await this.tasks.readMetadata(taskId)).title,
        taskRoots: this.tasks.readRoots, prices: await readModelPrices(this.paths.modelPrices) });
      if ("problems" in planned) return rejected(rejectUnloggedOperation("operation-input-invalid", "user", combinedProblem(planned.problems)), { problems: planned.problems });
      return { ok: true, value: { preview: previewOf(planned.plan) } };
    } catch (error) {
      if (error instanceof LinkReadFailure) return { ok: false, status: 500, body: { error: error.message, cause: "storage_io", created: false } };
      throw error;
    }
  }

  /**
   * Creates a linked run from a saved stage boundary of this task (charter 11; linkedRun.ts): a new task whose inherited/
   * holds the stages up to the boundary, waiting for the user with Auto off; nothing is sent, and this task is not changed.
   * The new task's author snapshot is this task's current one. Answers 201 with the new task's view.
   */
  async createLinked(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.root(taskId);
    if (!await this.tasks.ownFlow(taskId)) throw new ForeignFlowTask(taskId);
    const body = (isRecord(input) ? input : {}) as LinkSettingsInput & { title?: unknown };
    const { title: requestedTitle, ...settings } = body;
    const problems = requestedTitle !== undefined && (typeof requestedTitle !== "string" || !requestedTitle.trim() || requestedTitle.length > 500)
      ? [{ location: "linked run: title", value: shown(requestedTitle), acceptable: "a non-empty title of at most 500 characters, or no value" }] : [];
    if (problems.length) return rejected(rejectUnloggedOperation("operation-input-invalid", "user", combinedProblem(problems)), { problems });
    const now = this.tasks.now();
    const origin = await this.tasks.readMetadata(taskId);
    const boundaryLabel = isStageId(settings.boundaryStageId) ? stageLabel(settings.boundaryStageId) : "a stage";
    const title = typeof requestedTitle === "string" ? requestedTitle.trim() : `${origin.title} · linked run after ${boundaryLabel}`.slice(0, 500);
    const authors = await this.tasks.readAuthors(taskId).catch(() => null);
    const extraFiles = [
      { path: RESCUE_POLICY_PATH, content: `${JSON.stringify(RESCUE_POLICY)}\n` },
      { path: "service/metadata.json", content: `${JSON.stringify({ schemaVersion: 1, title, archived: false, revision: 0, updatedAt: now }, null, 2)}\n` },
      { path: "service/authors/authors-0001.json", content: `${JSON.stringify(authors
        ? { schemaVersion: 1, version: 1, savedAt: now, source: "origin_task_at_link", originTaskId: taskId, authors: authors.authors }
        : { schemaVersion: 1, version: 1, savedAt: now, source: "defaults_at_creation", authors: await this.tasks.defaultAuthors() }, null, 2)}\n` },
    ];
    let created: Awaited<ReturnType<typeof createLinkedRun>>;
    try {
      this.tasks.assertRoots();
      created = await createLinkedRun(root, settings, { tasksRoot: this.paths.tasks, relatedTaskRoots: this.tasks.readRoots, store: this.options.store, clock: this.options.clock, busy: taskRuntime(root).leased,
        title: origin.title, extraFiles, prices: await readModelPrices(this.paths.modelPrices), ...(this.options.engine?.build ? { build: this.options.engine.build } : {}) });
    } catch (error) {
      if (error instanceof LinkReadFailure) return { ok: false, status: 500, body: { error: error.message, cause: "storage_io", created: false } };
      // M12a review fix batch 10: also a price file that cannot be read while a cost value is given or derived, before anything is staged.
      if (error instanceof StorageIoError) return { ok: false, status: 500, body: { error: `${error.message}. No linked run was created (anything staged for it was removed), and this task was not changed.`, cause: "storage_io", created: false } };
      throw error;
    }
    if ("problems" in created) return rejected(rejectUnloggedOperation("operation-input-invalid", "user", combinedProblem(created.problems)), { problems: created.problems });
    await this.engine(created.taskId, this.tasks.root(created.taskId));
    return { ok: true, status: 201, value: await this.tasks.view(created.taskId) };
  }

  /**
   * The read-only ZIP export of this task, whole or (boundary) the checkpoint at a saved stage boundary. Nothing is written
   * or sent. The answer plans the archive (an export over the ZIP limits is refused here, before any file is read); the
   * route writes it entry by entry (TaskArchive.write).
   */
  async exportArchive(taskId: string, boundary: unknown): Promise<Answer<TaskArchive>> {
    const root = await this.root(taskId);
    if (boundary !== undefined && !isStageId(boundary))
      return rejected(rejectUnloggedOperation("operation-input-invalid", "user", { location: "export: boundary", value: shown(boundary), acceptable: "a navigator stage id of a saved stage boundary, or no boundary for the whole task" }));
    const archive = await taskArchive(root, { boundary: (boundary ?? null) as StageId | null, now: this.tasks.now() });
    if ("problems" in archive) return rejected(rejectUnloggedOperation("operation-input-invalid", "user", combinedProblem(archive.problems)), { problems: archive.problems });
    return { ok: true, value: archive };
  }

  async editMetadata(taskId: string, input: unknown): Promise<Answer<unknown>> {
    await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const unknown = Object.keys(body).filter(key => !["title", "archived", "expectedRevision"].includes(key));
    if (unknown.length) return rejected(await this.tasks.reject(taskId, "user", { location: `metadata: ${unknown.join(", ")}`, value: JSON.stringify(unknown), acceptable: "title and archived only" }));
    const saved = await this.tasks.editMetadata(taskId, { title: body.title, archived: body.archived });
    if (hasRejection(saved)) return rejected(saved.rejection);
    return { ok: true, value: await this.tasks.view(taskId) };
  }

  /**
   * Batch archive (the legacy Delete All): each lightweight task is archived (display metadata; its
   * directory stays); legacy ids go to the legacy overlay when the flag wiring provides one, which
   * archives only legacy sessions that exist and have no active request. A lightweight id is never
   * sent to the legacy archive. Every id not archived is listed with its reason.
   */
  async archiveMany(input: unknown): Promise<Answer<{ archived: { lightweight: string[]; legacy: string[] }; notArchived: string[];
    notArchivedReasons: { id: string; reason: string }[] }>> {
    const ids = isRecord(input) && Array.isArray(input.taskIds) ? input.taskIds : null;
    if (!ids || !ids.length || ids.length > 1000 || ids.some(id => typeof id !== "string"))
      return rejected(rejectUnloggedOperation("operation-input-invalid", "user", { location: "taskIds", value: JSON.stringify(isRecord(input) ? input.taskIds : input) ?? "(missing)", acceptable: "a list of 1 to 1000 task ids" }));
    const lightweight: string[] = [], legacyIds: string[] = [], reasons: { id: string; reason: string }[] = [];
    for (const id of ids as string[]) {
      if (await this.tasks.exists(id)) {
        if (!await this.tasks.ownFlow(id)) { reasons.push({ id, reason: "a task of another flow is not changed by this service" }); continue; }
        // Each task is archived on its own: a write that fails leaves that task as it was and is reported
        // with it, while the tasks archived before it stay archived (the answer lists both).
        let saved: Awaited<ReturnType<LightweightTasks["editMetadata"]>>;
        const release = this.beginTaskWrite(id);
        if (!release) { reasons.push({ id, reason: "its move to the Recycle Bin is in progress" }); continue; }
        try { saved = await this.tasks.editMetadata(id, { archived: true }); }
        catch (error) { reasons.push({ id, reason: `its metadata could not be written (${errorText(error)}); it is not archived` }); continue; }
        finally { release(); }
        if (hasRejection(saved)) reasons.push({ id, reason: saved.rejection.message }); else lightweight.push(id);
      } else if (/^v4-[A-Za-z0-9]/.test(id) && this.options.legacy) legacyIds.push(id);
      else reasons.push({ id, reason: "no task with this id" });
    }
    let legacy: string[] = [];
    if (legacyIds.length) {
      // A failure of the legacy archive (its overlay cannot be written, say) leaves those ids not archived
      // and is reported with them; the lightweight tasks archived above stay archived and are listed.
      let outcome: Awaited<ReturnType<LegacyArchive["archive"]>>;
      try { outcome = await this.options.legacy!.archive(legacyIds); }
      catch (error) { outcome = { archived: [], notArchived: legacyIds.map(id => ({ id, reason: `the legacy archive failed (${errorText(error)}); it is not archived` })) }; }
      legacy = outcome.archived;
      reasons.push(...outcome.notArchived);
    }
    return { ok: true, value: { archived: { lightweight, legacy }, notArchived: reasons.map(item => item.id), notArchivedReasons: reasons } };
  }

  /** Hold a task's HTTP write slot until the handler finishes, even if its connection closes first. */
  beginTaskWrite(taskId: string): (() => void) | null {
    if (this.recycling.has(taskId)) return null;
    this.taskWrites.set(taskId, (this.taskWrites.get(taskId) ?? 0) + 1);
    return () => {
      const remaining = this.taskWrites.get(taskId)! - 1;
      if (remaining) this.taskWrites.set(taskId, remaining);
      else this.taskWrites.delete(taskId);
    };
  }

  async recycleTask(taskId: string): Promise<Answer<{ recycled: true }>> {
    const refused = (error: string): Answer<never> => ({ ok: false, status: 409, body: { error } });
    if (this.recycling.has(taskId) || this.taskWrites.has(taskId)) return refused("This project is being changed. Wait before moving it to the Recycle Bin.");
    this.recycling.add(taskId);
    try {
      const root = await this.root(taskId);
      const store = new FileRunStore(root, this.options.store);
      const matches = async () => {
        const identity = checkTaskIdentity(await store.readJson("task.json"), LIGHTWEIGHT_FLOW_ID);
        return identity.kind === "match" && identity.recordedTaskId === taskId;
      };
      if (!await matches()) return refused("The project identity could not be verified.");
      const locked = await store.tryWithLock(async () => {
        if (!await matches()) return refused("The project identity could not be verified.");
        const view = await this.tasks.state(taskId);
        const control = await readControl(store, this.tasks.now());
        if (!view.position || control.auto || view.busy || view.machine.kind === "executing" || view.openCall
          || this.runner.active(taskId) || taskRuntime(root).leased || this.pdf.busyWith(root) || this.options.programs?.running(root).length
          || await pendingRedo(store))
          return refused("This project has active or unresolved work. Finish it and turn off Auto before moving it to the Recycle Bin.");
        if (this.tasks.root(taskId) !== root) return refused("The project directory changed.");
        assertPlainTaskRoot(root);
        await (this.options.recycleDirectory ?? recycleTaskDirectory)(root);
        this.engines.forget(taskId);
        discardTaskRuntime(root);
        return { ok: true, value: { recycled: true } } as const;
      }, { existingRootOnly: true });
      return locked.acquired ? locked.value : refused("Another process holds this project. Wait before moving it to the Recycle Bin.");
    } catch (error) {
      if (error instanceof TaskNotFound) return { ok: false, status: 404, body: { error: error.message } };
      return refused(`Windows Recycle Bin move was not confirmed. ${errorText(error)}`);
    } finally {
      this.recycling.delete(taskId);
    }
  }

  /** The confirmed Delete All covers archived lightweight tasks as well as the projects on screen. */
  async recycleMany(input: unknown): Promise<Answer<unknown>> {
    const ids = isRecord(input) && Array.isArray(input.taskIds) ? input.taskIds : null;
    if (!ids || ids.length > 1000 || ids.some(id => typeof id !== "string"))
      return rejected(rejectUnloggedOperation("operation-input-invalid", "user", { location: "taskIds", value: "(invalid)", acceptable: "a list of up to 1000 project ids" }));
    const lightweight = new Set([...await this.tasks.ids(), ...ids.filter(isTaskId)]);
    const recycled: string[] = [], kept: Array<{ id: string; reason: string }> = [];
    for (const id of lightweight) {
      const result = await this.recycleTask(id);
      if (result.ok) recycled.push(id);
      else kept.push({ id, reason: String(result.body.error) });
    }
    const legacyIds = [...new Set((ids as string[]).filter(id => !isTaskId(id)))];
    let archivedLegacy: string[] = [];
    if (legacyIds.length) {
      const result = await this.archiveMany({ taskIds: legacyIds });
      if (!result.ok) return result;
      archivedLegacy = result.value.archived.legacy;
      kept.push(...result.value.notArchivedReasons);
    }
    return { ok: true, value: { recycled, archivedLegacy, kept } };
  }

  // ---------------------------------------------------------------- control

  async appendGoal(taskId: string, text: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    return this.result(taskId, await (await this.engine(taskId, root)).appendUserGoal(text as string));
  }

  async setBoundary(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const stage = isRecord(input) ? input.stopAfterStageId : undefined;
    const engine = await this.engine(taskId, root);
    const result = await engine.setStopBoundary(stage as StageId | null);
    // A run that no longer waits at a boundary continues when Auto is on.
    if (!result.rejection) await this.runner.scheduleAuto(taskId, root, engine);
    return this.result(taskId, result);
  }

  /**
   * Run configuration: supplementary round cap, writing reserve, hard request budget, the author model
   * (the ChairAI selection; null uses the manual channel), the reviewer model (recorded; used from M11a)
   * and declared model input limits (app-data/lightweight/model-limits.json, shared by all tasks; each
   * change is recorded in model-limits-history.jsonl and in this task's activity). M12a part B2: the cost
   * and time budgets and their writing reserves (control.json, with the others), and the declared model
   * prices (app-data/lightweight/model-prices.json, shared by all tasks, recorded as the limits are, in
   * model-prices-history.jsonl and the activity). Every value is checked before anything is saved, and
   * every problem is reported in one rejection. The control values are written in one change of
   * control.json; when a later file (the reviewer model, the declared limits, the declared prices)
   * cannot be written, the answer names what was saved and what was not.
   */
  async setRunConfig(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const engine = await this.engine(taskId, root);
    const body = isRecord(input) ? input : {};
    const keys = Object.keys(body);
    const unknown = keys.filter(key => !(RUN_CONFIG_FIELDS as readonly string[]).includes(key));
    const problems: InputProblem[] = [];
    if (!keys.length) problems.push({ location: "run-config", value: "{}", acceptable: `one or more of ${RUN_CONFIG_FIELDS.join(", ")}` });
    if (unknown.length) problems.push({ location: `run-config: ${unknown.join(", ")}`, value: JSON.stringify(unknown), acceptable: `one or more of ${RUN_CONFIG_FIELDS.join(", ")}` });
    const settings: RunSettingsInput = {};
    for (const key of RUN_SETTINGS_FIELDS) if (body[key] !== undefined) settings[key] = body[key];
    problems.push(...runSettingsProblems(settings));
    if (body.reviewerModelId !== undefined && body.reviewerModelId !== null && (typeof body.reviewerModelId !== "string" || !body.reviewerModelId.trim()))
      problems.push({ location: "run-config: reviewerModelId", value: shown(body.reviewerModelId), acceptable: "a model id as text, or null (the author model)" });
    const limits = body.modelLimits === undefined ? null : this.modelLimitsChanges(body.modelLimits);
    if (limits && "problems" in limits) problems.push(...limits.problems);
    const limitChanges = limits && "models" in limits ? limits.models : null;
    const prices = body.modelPrices === undefined ? null : this.modelPricesChanges(body.modelPrices, await this.declaredPricesFile());
    if (prices && "problems" in prices) problems.push(...prices.problems);
    const priceChanges = prices && "changes" in prices ? prices.changes : null;
    if (problems.length) return rejected(await this.tasks.reject(taskId, "user", combinedProblem(problems)), { problems });
    // M12a review fix batch 2 (findings 9 and 12): a cost value is kept with the currency it is given in: the one this request declares, or
    // the one declared now (as checked again in the serial queue when the request changes the prices, else read before anything is saved;
    // a price file that cannot be read is a storage error, review finding 13). null: no currency is declared (or the file cannot be parsed).
    const givesCost = [settings.costLimit, settings.writingReserveCost].some(value => value !== undefined && value !== null);
    const save = async (pricesFile: PricesFile | null): Promise<Answer<never> | null> => {
      const saved: string[] = [];
      const costCurrency = !givesCost ? undefined
        : priceChanges?.currency ?? declaredCurrency(pricesFile ?? await this.readPricesFile(new FileRunStore(this.paths.root, this.options.store)));
      try {
        if (Object.keys(settings).length) {
          const result = await engine.setRunSettings(settings, "user", costCurrency === undefined ? {} : { costCurrency });
          if (result.rejection) return rejected(result.rejection);
          saved.push(...Object.keys(settings));
        }
        if (body.reviewerModelId !== undefined) {
          await this.tasks.saveReviewerModel(taskId, (body.reviewerModelId as string | null)?.trim?.() ?? null);
          saved.push("reviewerModelId");
        }
        // An empty object declares nothing: nothing is written or recorded.
        if (limitChanges && Object.keys(limitChanges).length) { await this.saveModelLimits(taskId, root, limitChanges); saved.push("modelLimits"); }
        if (priceChanges && pricesFile) { await this.writeModelPrices(taskId, root, priceChanges, pricesFile); saved.push("modelPrices"); }
      } catch (error) {
        // Nothing saved yet: the storage answer ("nothing else was changed") is true as it stands.
        if (!saved.length) throw error;
        throw new PartialSaveError(saved, keys.filter(key => !saved.includes(key)), error);
      }
      return null;
    };
    // A change of the declared prices (shared by every task) is checked again and saved in the serial queue of model-prices.json, with
    // the rest of the request after that check (review ruling F3): when another change saved meanwhile changed the declared currency, or
    // left a price this request would read in a currency it was not given in, the request is refused before anything of it is saved.
    const refused = priceChanges && (priceChanges.currency !== undefined || Object.keys(priceChanges.models).length)
      ? await this.modelPricesQueued(async () => {
        const file = await this.readPricesFile(new FileRunStore(this.paths.root, this.options.store));
        const conflicts = this.modelPricesConflicts(body.modelPrices, priceChanges.checkedCurrency, file);
        if (conflicts.length) return rejected(await this.tasks.reject(taskId, "user", combinedProblem(conflicts)), { problems: conflicts });
        return save(file);
      })
      : await save(null);
    return refused ?? { ok: true, value: await this.tasks.view(taskId) };
  }

  /** The declared-limit changes of a run-config request, or every problem found in them. */
  private modelLimitsChanges(value: unknown): { problems: InputProblem[] } | { models: Record<string, { inputTokens: number } | null> } {
    const acceptable = "an object from model id to {\"inputTokens\": a positive integer}, or to null to remove a declaration";
    if (!isRecord(value)) return { problems: [{ location: "run-config: modelLimits", value: JSON.stringify(value) ?? "(missing)", acceptable }] };
    const models: Record<string, { inputTokens: number } | null> = {};
    const problems: InputProblem[] = [];
    for (const [id, limit] of Object.entries(value)) {
      if (!id.trim()) { problems.push({ location: "run-config: modelLimits", value: JSON.stringify(id), acceptable }); continue; }
      if (limit === null) { models[id] = null; continue; }
      if (!isRecord(limit) || Object.keys(limit).some(key => key !== "inputTokens") || !Number.isSafeInteger(limit.inputTokens) || (limit.inputTokens as number) <= 0) {
        problems.push({ location: `run-config: modelLimits.${id}`, value: JSON.stringify(limit), acceptable });
        continue;
      }
      models[id] = { inputTokens: limit.inputTokens as number };
    }
    return problems.length ? { problems } : { models };
  }

  /**
   * The declared model input limits are shared by every task (charter 5: the value declared for the
   * model). Changes are read, merged and written one after another in this process, so two requests
   * never lose each other's change; each change is recorded with the task it was made through, in
   * model-limits-history.jsonl and in that task's activity (a later request of any task records the
   * limit it used in its inputs.json).
   */
  private saveModelLimits(taskId: string, root: string, changes: Record<string, { inputTokens: number } | null>): Promise<void> {
    const next = this.modelLimitWrites.catch(() => undefined).then(async () => {
      const store = new FileRunStore(this.paths.root, this.options.store);
      const current = await store.readOptionalJson<{ schemaVersion?: number; models?: Record<string, unknown> }>("model-limits.json");
      const models: Record<string, unknown> = isRecord(current?.models) ? { ...current!.models } : {};
      for (const [id, limit] of Object.entries(changes)) { if (limit === null) delete models[id]; else models[id] = limit; }
      await store.writeJson("model-limits.json", { schemaVersion: 1, models });
      const at = this.tasks.now();
      await store.appendLine(MODEL_LIMITS_HISTORY, JSON.stringify({ schemaVersion: 1, at, taskId, changes })).catch(() => undefined);
      await new RunLog(new FileRunStore(root, this.options.store), () => this.tasks.now()).activityBestEffort({ kind: "model_limits", stageId: null,
        detail: `The user changed the declared model input limits (shared by all tasks) through this task's run configuration: ${JSON.stringify(changes)}.` });
    });
    this.modelLimitWrites = next.catch(() => undefined);
    return next;
  }

  /**
   * model-prices.json as it is now, for checking a change before anything is saved. A file that cannot be read (an I/O failure other than
   * its absence) is a storage error, answered as one before anything is saved (review ruling F2; M12a review fix batch 2, finding 13):
   * before, it was read here as declaring no currency, so the change was refused as a user input problem ("no currency is declared
   * yet") and recorded as a user_action rejection, or, checked against no currency, refused in the serial queue as if another change
   * had declared the currency meanwhile.
   */
  private async declaredPricesFile(): Promise<PricesFile> {
    return this.readPricesFile(new FileRunStore(this.paths.root, this.options.store));
  }

  /** Reads model-prices.json for a change (review rulings F2, G3): bytes that cannot be parsed as the declaration are returned with the reason; an I/O failure throws. */
  private async readPricesFile(store: FileRunStore): Promise<PricesFile> {
    let bytes: Buffer;
    try { bytes = await store.readBytes(this.paths.modelPricesFile); }
    catch (error) { if (error instanceof StorageIoError && error.code === "ENOENT") return { state: "absent" }; throw error; }
    const text = bytes.toString("utf8").trim(); // trim also removes a byte order mark (U+FEFF), as budget.ts parseModelPrices
    if (!text) return { state: "absent" };
    let value: unknown;
    try { value = JSON.parse(text); }
    catch (error) { return { state: "unparseable", bytes, reason: `it is not JSON: ${error instanceof Error ? error.message : String(error)}` }; }
    if (!isRecord(value)) return { state: "unparseable", bytes, reason: "it is not a JSON object" };
    if (value.models !== undefined && !isRecord(value.models)) return { state: "unparseable", bytes, reason: "its models value is not an object" };
    // Review ruling G3: prices listed with no currency named declare nothing (budget.ts parseModelPrices, the same condition); rewriting
    // the file in the currency of a change would silently read them in that currency, so their bytes are kept aside as for F2.
    if (isRecord(value.models) && Object.keys(value.models).length && !(typeof value.currency === "string" && value.currency.trim()))
      return { state: "unparseable", bytes, reason: `it lists prices but names no currency${value.currency === undefined ? "" : ` (its currency value is ${JSON.stringify(value.currency)})`}` };
    return { state: "read", value };
  }

  /** Runs a read-modify-write of the global model-prices.json after the ones before it in this process. */
  private modelPricesQueued<T>(work: () => Promise<T>): Promise<T> {
    const next = this.modelPriceWrites.catch(() => undefined).then(work);
    this.modelPriceWrites = next.catch(() => undefined);
    return next;
  }

  /**
   * The checks of a price change made again in the serial queue, against the file as it is now (review ruling F3): the declared currency
   * must be the one the request was checked against (a change saved meanwhile may have changed it), and the currency rules of
   * modelPricesChanges must still hold (a price declared meanwhile in the currency this request replaces is restated or removed).
   */
  private modelPricesConflicts(value: unknown, checkedCurrency: string | null, file: PricesFile): InputProblem[] {
    const now = declaredCurrency(file);
    const conflicts: InputProblem[] = [];
    if (now !== checkedCurrency)
      conflicts.push({ location: "run-config: modelPrices", value: `the declared currency is ${now ?? "none"} now`,
        acceptable: `the prices of a request checked against the declared currency ${checkedCurrency ?? "none"}: another change of the declared prices, saved after this request was checked, made the declared currency ${now ?? "none"}; nothing of this request was saved; send it again for the prices declared now` });
    const again = this.modelPricesChanges(value, file);
    if ("problems" in again) conflicts.push(...again.problems);
    return conflicts;
  }

  /**
   * The declared-price changes of a run-config request (M12a part B2, decision D13), or every problem found in them:
   * {currency?, models?: {<model id>: {inputPerMillionTokens, outputPerMillionTokens} | null}}, a price per million tokens in the
   * file's currency, null removing a model's price. A price needs a currency; a change of the currency restates or removes every price
   * declared in the earlier one, so that no price is ever read in a currency it was not given in.
   */
  private modelPricesChanges(value: unknown, file: PricesFile | null): { problems: InputProblem[] } | { changes: ModelPriceChanges } {
    const acceptable = "an object {\"currency\": the currency of the prices as text, \"models\": {model id: {\"inputPerMillionTokens\": a non-negative number, \"outputPerMillionTokens\": a non-negative number}, or null to remove a declaration}}, with either or both";
    if (!isRecord(value) || !Object.keys(value).length || Object.keys(value).some(key => key !== "currency" && key !== "models"))
      return { problems: [{ location: "run-config: modelPrices", value: shown(value), acceptable }] };
    const problems: InputProblem[] = [];
    let currency: string | undefined;
    if (value.currency !== undefined) {
      if (typeof value.currency !== "string" || !value.currency.trim() || value.currency.trim().length > 32)
        problems.push({ location: "run-config: modelPrices.currency", value: shown(value.currency), acceptable: "the currency of the declared prices as non-empty text of at most 32 characters (for example USD)" });
      else currency = value.currency.trim();
    }
    const models: Record<string, DeclaredPrice | null> = {};
    if (value.models !== undefined && !isRecord(value.models)) problems.push({ location: "run-config: modelPrices.models", value: shown(value.models), acceptable });
    const amount = (item: unknown): item is number => typeof item === "number" && Number.isFinite(item) && item >= 0;
    for (const [id, price] of Object.entries(isRecord(value.models) ? value.models : {})) {
      if (!id.trim()) { problems.push({ location: "run-config: modelPrices.models", value: JSON.stringify(id), acceptable: "a model id as non-empty text" }); continue; }
      if (price === null) { models[id] = null; continue; }
      if (!isRecord(price) || Object.keys(price).some(key => key !== "inputPerMillionTokens" && key !== "outputPerMillionTokens") || !amount(price.inputPerMillionTokens) || !amount(price.outputPerMillionTokens)) {
        problems.push({ location: `run-config: modelPrices.models.${id}`, value: shown(price),
          acceptable: "{\"inputPerMillionTokens\": a non-negative number, \"outputPerMillionTokens\": a non-negative number} in the currency of the declared prices, or null to remove the declaration" });
        continue;
      }
      models[id] = { inputPerMillionTokens: price.inputPerMillionTokens, outputPerMillionTokens: price.outputPerMillionTokens };
    }
    if (problems.length) return { problems };
    const declared = file?.state === "read" && isRecord(file.value.models) ? file.value.models : {};
    const before = declaredCurrency(file);
    if (!(currency ?? before) && Object.values(models).some(price => price !== null))
      problems.push({ location: "run-config: modelPrices.currency", value: "(missing)", acceptable: file?.state === "unparseable"
        ? `the currency of the prices (model-prices.json cannot be parsed: ${file.reason}; so no currency is declared now)`
        : "the currency of the prices (no currency is declared yet)" });
    // The prices declared in the file's currency (an entry that names its own currency is already read in that one only).
    const restate = currency && before && currency !== before
      ? Object.entries(declared).filter(([id, entry]) => !(id in models) && !(isRecord(entry) && entry.currency !== undefined)).map(([id]) => id) : [];
    if (restate.length)
      problems.push({ location: "run-config: modelPrices.currency", value: shown(currency),
        acceptable: `${before} (the currency of the prices declared now), or ${currency} with every price declared in ${before} restated or removed (null) in the same request: ${restate.join(", ")}` });
    return problems.length ? { problems } : { changes: { ...(currency !== undefined ? { currency } : {}), models, checkedCurrency: before } };
  }

  /**
   * The declared model prices are shared by every task (decision D13, as the declared limits): a change is checked again, merged and
   * written in the serial queue of model-prices.json (setRunConfig, review ruling F3), so two requests never lose each other's change and
   * no price is ever read in a currency it was not given in; each change is recorded with the task it was made through, in
   * model-prices-history.jsonl and in that task's activity. A price is computed into the cost when the budget is judged (D14), so a
   * corrected price corrects the cost of every task from the next request and view on. A file that cannot be parsed as the declaration
   * (review ruling F2) declares nothing (budget.ts readModelPrices); its bytes are kept beside it (model-prices.unreadable-<time>.json)
   * and the declaration is written anew from this change, and the history line and the activity say so. When the last price is
   * removed, the declared currency is kept. M12a review fix batch 2: a change of the currency keeps the first currency the file declared
   * (firstCurrency) and the activity says that the cost values read in the replaced currency are not applied until restated (budget.ts
   * costValueCurrency; no other task's records are written).
   */
  private async writeModelPrices(taskId: string, root: string, changes: ModelPriceChanges, file: PricesFile): Promise<void> {
    const store = new FileRunStore(this.paths.root, this.options.store);
    const at = this.tasks.now();
    const models: Record<string, unknown> = file.state === "read" && isRecord(file.value.models) ? { ...file.value.models } : {};
    const before = declaredCurrency(file);
    const currency = changes.currency ?? before;
    // M12a review fix batch 2 (findings 9 and 12): the first currency the file declared is kept (firstCurrency) once a change replaces it:
    // a cost value given while no currency was declared is read in it, so a later change of the currency never re-reads it unseen.
    const recordedFirst = file.state === "read" && typeof file.value.firstCurrency === "string" && file.value.firstCurrency.trim() ? file.value.firstCurrency.trim() : null;
    const firstCurrency = recordedFirst ?? before ?? currency;
    let keptAside: string | null = null;
    if (file.state === "unparseable") {
      const extension = path.posix.extname(this.paths.modelPricesFile);
      keptAside = `${this.paths.modelPricesFile.slice(0, this.paths.modelPricesFile.length - extension.length)}.unreadable-${at.replace(/[^0-9A-Za-z-]/g, "-")}${extension}`;
      await store.writeText(keptAside, file.bytes);
    }
    for (const [id, price] of Object.entries(changes.models)) { if (price === null) delete models[id]; else models[id] = price; }
    await store.writeJson(this.paths.modelPricesFile, { schemaVersion: 1, currency, ...(firstCurrency !== null && firstCurrency !== currency ? { firstCurrency } : {}), models });
    const { checkedCurrency: _checked, ...recorded } = changes;
    void _checked;
    const unparseable = file.state === "unparseable" ? { unparseable: { reason: file.reason, keptAs: keptAside } } : {};
    await store.appendLine(MODEL_PRICES_HISTORY, JSON.stringify({ schemaVersion: 1, at, taskId, changes: recorded, ...unparseable })).catch(() => undefined);
    const replaced = file.state === "unparseable"
      ? ` model-prices.json could not be parsed (${file.reason}), so it declared no price; its bytes were kept as ${keptAside} and the declared prices were written anew from this change only.` : "";
    const recurrency = before !== null && currency !== before
      ? ` The declared currency changed from ${before} to ${currency}: a cost budget or writing reserve of cost read in ${before} (in any task) is set but not applied until it is restated.` : "";
    await new RunLog(new FileRunStore(root, this.options.store), () => this.tasks.now()).activityBestEffort({ kind: "model_prices", stageId: null,
      detail: `The user changed the declared model prices (shared by all tasks; the cost of API calls is computed at the prices declared now) through this task's run configuration: ${JSON.stringify(recorded)}.${replaced}${recurrency}` });
  }

  async readModelLimits(): Promise<unknown> {
    return new FileRunStore(this.paths.root).readOptionalJson<unknown>("model-limits.json").catch(() => null) ?? { schemaVersion: 1, models: {} };
  }

  /**
   * Continue: runs the current stage (tool rounds included) and stops before the next stage when Auto is
   * off. A model sent with it (the ChairAI selection) is applied only once this Continue holds the task:
   * a Continue refused because another operation runs changes nothing, and a running stage keeps its model.
   */
  async advance(taskId: string, input: unknown = {}, fromChat = false): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const modelId = body.modelId === undefined || body.modelId === null || body.modelId === "" ? undefined : body.modelId;
    if (modelId !== undefined && (typeof modelId !== "string" || !modelId.trim()))
      return rejected(await this.tasks.reject(taskId, "user", { location: "advance: modelId", value: shown(modelId), acceptable: "the id of a registered model as non-empty text, or no value (keep the selected model)" }));
    const options = modelId === undefined ? {} : { modelId: modelId as string };
    return this.answer(taskId, await this.runner.start(taskId, root, fromChat ? "chat continue" : "advance",
      engine => fromChat ? engine.continueFromChat(options) : engine.advance("user", options)));
  }

  private async redoFromChat(taskId: string, input: Record<string, unknown>, note: string | null): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const expected = isRecord(input.expectedDelivery) ? input.expectedDelivery : {};
    if (isStageId(expected.stageId)) {
      const job = this.pdf.pending(root, expected.stageId) ?? this.pdf.pending(root, expected.stageId, "manuscript");
      if (job) return rejected(await this.tasks.reject(taskId, "user", { location: "chat redo: stageId", value: `${expected.stageId} (PDF ${job.state})`,
        acceptable: "redo after the stage's PDF compile has ended" }, expected.stageId), { view: await this.tasks.view(taskId) });
    }
    const modelId = input.modelId ?? input.chairAiModelId;
    if (modelId !== undefined && modelId !== null && modelId !== "" && (typeof modelId !== "string" || !modelId.trim()))
      return rejected(await this.tasks.reject(taskId, "user", { location: "chat redo: modelId", value: shown(modelId), acceptable: "a registered model id, or no value" }));
    return this.answer(taskId, await this.runner.start(taskId, root, "chat redo", engine => engine.redoFromChat(input.expectedDelivery, note,
      typeof modelId === "string" && modelId ? { modelId } : {})));
  }

  /**
   * Auto on or off (control.json, persistent; off after every restart). On: the runner schedules the next
   * step; a model sent with it (the ChairAI selection) is applied only while no operation holds the task
   * (otherwise the request is refused and nothing changes). As with Continue, no model, an empty one or
   * null keeps the selected model. Off takes effect in this process at once, even when control.json
   * cannot be written (the answer says so); a model sent with Auto off is not applied.
   */
  async setAuto(taskId: string, input: { enabled?: unknown; modelId?: unknown; clearBoundary?: unknown }): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const engine = await this.engine(taskId, root);
    const enabled = input.enabled;
    let modelId: unknown = input.modelId === undefined || input.modelId === null || input.modelId === "" ? undefined : input.modelId;
    if (input.clearBoundary !== undefined && typeof input.clearBoundary !== "boolean")
      return rejected(await this.tasks.reject(taskId, "user", { location: "Auto setting: clearBoundary", value: shown(input.clearBoundary), acceptable: "true or false" }));
    if (input.clearBoundary === true) {
      modelId ??= (await engine.getState()).control.modelId;
      if (modelId !== null) {
        const source = this.options.models;
        const models = Array.isArray(source) ? source : source ? await (source as RuntimeModelSource).loadModelsForRuntime() : [];
        if (typeof modelId !== "string" || !models.some(model => model?.id === modelId))
          return rejected(await this.tasks.reject(taskId, "user", { location: "Auto setting: modelId", value: shown(modelId), acceptable: "an existing registered model before releasing the boundary" }));
      }
    }
    if (enabled === false) this.runner.holdAuto(taskId);
    let result: OperationResult;
    try { result = await engine.setAuto(enabled as boolean, "user", { ...(enabled === true && modelId !== undefined ? { modelId: modelId as string | null } : {}),
      ...(input.clearBoundary !== undefined ? { clearBoundary: input.clearBoundary } : {}) }); }
    catch (error) {
      if (enabled === false && error instanceof StorageIoError) throw new AutoOffNotSaved(error);
      throw error;
    }
    if (result.rejection) return rejected(result.rejection, { view: await this.tasks.view(taskId) });
    this.runner.releaseAuto(taskId);
    if (enabled === true) await this.runner.scheduleAuto(taskId, root, engine);
    const view = await this.tasks.view(taskId);
    if (enabled === false && modelId !== undefined && modelId !== view.runConfig.modelId)
      return { ok: true, value: { ...view, notice: "Auto is off. Auto off selects no model, so the modelId sent with it was not applied." } };
    return { ok: true, value: view };
  }

  /**
   * The legacy interface's Auto On (POST auto-research/resume; its Auto button sends this call): Auto is
   * turned on (with the model sent, as for POST auto), and a run that waits because of a user pause or
   * stop is resumed, so Auto carries on from there.
   */
  async autoResearchResume(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const body = isRecord(input) ? input : {};
    const on = await this.setAuto(taskId, { enabled: true, modelId: body.modelId ?? body.chairAiModelId, clearBoundary: body.clearBoundary });
    if (!on.ok) return on;
    // The explicit branch already resumed the saved control under its lease. A pause/stop
    // arriving afterwards is new user intent and must never be cleared by a second resume.
    if (body.clearBoundary === true) return on;
    const machine = (await this.tasks.state(taskId)).machine;
    if (machine.kind === "waiting_user" && ["user_paused", "user_stopped"].includes(machine.reason)) return this.resume(taskId);
    return on;
  }

  /**
   * M10a (charter 4; UI-09): the user's redo of the stage just delivered (POST /tasks/:id/redo {stageId}). It is
   * refused (409, operation-input-invalid) when the stage is not the most recently delivered one, when the next stage
   * has sent any call, or while the stage's reading version is queued or compiling (that job writes into the delivery
   * that moves to history/; it takes no model call and ends on its own). This check is made before the redo holds the
   * task, so a compile can still be queued in between; the PDF queue itself writes on the edit queue the redo holds and
   * only for the delivery it compiled (render/queue.ts run; M10a review, batch 3). Nothing is sent: the stage runs again at the
   * next Continue, or at once when Auto is on (the runner schedules the next step, as after a stop-boundary change).
   * A redo that failed answers 500 (cause storage_io) and says whether it was rolled back or completes later.
   */
  async redo(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const unknownKeys = Object.keys(body).filter(key => key !== "stageId");
    if (unknownKeys.length)
      return rejected(await this.tasks.reject(taskId, "user", { location: `redo: ${unknownKeys.join(", ")}`, value: JSON.stringify(unknownKeys), acceptable: "stageId only" }));
    const stageId = body.stageId;
    if (isStageId(stageId)) {
      // M13a B3: likewise its manuscript PDF (it writes into the same presentations directory, which moves to history/).
      const job = this.pdf.pending(root, stageId);
      const manuscriptJob = job ? null : this.pdf.pending(root, stageId, "manuscript");
      if (job || manuscriptJob) return rejected(await this.tasks.reject(taskId, "user", { location: "redo: stageId",
        value: `${stageId} (its ${job ? "reading version" : "manuscript PDF"} is ${(job ?? manuscriptJob)!.state} now)`,
        acceptable: `redo once the ${job ? "reading-version" : "manuscript PDF"} compile of this stage has ended (it takes no model call and ends on its own)` }, stageId), { view: await this.tasks.view(taskId) });
    }
    const result = await this.runner.run(taskId, root, "redo", engine => engine.redoStage(stageId, "user")) as RedoOperationResult;
    if (result.rejection) return rejected(result.rejection, { view: await this.tasks.view(taskId) });
    const view = await this.tasks.view(taskId);
    if (result.redo?.status === "completed") return { ok: true, value: { redo: result.redo, view } };
    return { ok: false, status: 500, body: { error: result.redo?.detail ?? "The redo did not complete.", cause: "storage_io", redo: result.redo ?? null, view } };
  }

  /**
   * M10a (charter 4; UI-09): a user edit of an authoritative file (POST /tasks/:id/edits {path, content, editor?,
   * baseSha256?}), saved as a new version with its editor; the version it replaces is kept. An edited stage body gets
   * its reading version compiled again (no model call). Unknown keys and unusable values are refused together (409).
   */
  async edit(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const unknownKeys = Object.keys(body).filter(key => !["path", "content", "editor", "baseSha256"].includes(key));
    if (unknownKeys.length)
      return rejected(await this.tasks.reject(taskId, "user", { location: `edit: ${unknownKeys.join(", ")}`, value: JSON.stringify(unknownKeys), acceptable: "path, content, editor and baseSha256 only" }));
    const engine = await this.engine(taskId, root);
    const result = await engine.editFile(body as unknown as EditInput, "user");
    if (result.rejection) return rejected(result.rejection, { view: await this.tasks.view(taskId) });
    const edit = result.edit!;
    let queued: unknown = null;
    let manuscriptQueued: unknown = null;
    if (edit.kind === "saved" && edit.file.stageId) {
      if (edit.file.role === "stage_body") queued = this.pdf.enqueue(root, edit.file.stageId, "edit");
      // M13a B3: a file of the manuscript the stage's delivery registered (a manuscript file, or Manuscript Draft's body) is compiled again too.
      if ((await this.registeredManuscriptOf(taskId, edit.file.stageId))?.includes(edit.file.path)) manuscriptQueued = this.pdf.enqueue(root, edit.file.stageId, "edit", "manuscript");
    }
    // M13a part D (design R15): a saved edit after the Final Report gives the local part a new version, once its compiles have ended.
    if (edit.kind === "saved") await this.syncLocalConclusion(taskId, root, "edit");
    return { ok: true, value: { edit: edit.kind === "saved" ? { saved: true, record: edit.record, kept: edit.kept, pdf: queued, manuscriptPdf: manuscriptQueued }
      : { saved: false, path: edit.file.path, notice: "The content is the same as the current version; nothing was saved." },
      view: await this.tasks.view(taskId) } };
  }

  /**
   * M13a part A (decision D6; file-handoff.md section 34 A): changes made outside the application are registered only while a request is
   * prepared, and after the Final Report none is; a manuscript file changed in another editor afterwards (its files have no Edit on the
   * page) would never be registered, so the local actions that follow the Final Report (parts B and D: the local conclusion's sync, also
   * at the startup scan, and the manuscript PDF build; the source bundle export is a GET and never writes, coordinator ruling on part B's
   * J20) call this first. It runs the engine's external-edit check
   * (edits.ts registerExternalEdits: version files, run/edits.jsonl, the external_edit event and activity) on the task's edit queue, for
   * a task whose Final Report is delivered (run/state.json, read on the queue) while no redo is pending; otherwise it checks nothing and
   * answers null. Opening a task and every GET still write nothing (file-handoff.md section 27). A failure is thrown for the caller to
   * report; nothing pauses and the run state is not written.
   */
  async registerLocalChanges(taskId: string): Promise<CheckOutcome | null> {
    await this.writable(taskId);
    const store = this.tasks.store(taskId);
    let checked = false;
    const outcome = await registerExternalEdits(store, new RunLog(store, () => this.tasks.now()), async () => {
      const state = await store.readState();
      if (!state.position.delivered.includes(FINAL_REPORT) || await pendingRedo(store)) return null;
      checked = true;
      return state.position.delivered;
    }, this.tasks.now());
    return checked ? outcome : null;
  }

  /** Pause and stop take effect in this process at once; when control.json cannot be written the answer says so (ControlNotSaved). */
  async pause(taskId: string): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    try { await (await this.engine(taskId, root)).pause(); }
    catch (error) { if (error instanceof StorageIoError) throw new ControlNotSaved("pause", error); throw error; }
    return { ok: true, value: await this.tasks.view(taskId) };
  }

  async stop(taskId: string): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    try { await (await this.engine(taskId, root)).stop(); }
    catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      // Stop turns Auto off; control.json still says on, so Auto is held off in this process.
      this.runner.holdAuto(taskId);
      throw new ControlNotSaved("stop", error);
    }
    return { ok: true, value: await this.tasks.view(taskId) };
  }

  /**
   * Cancel ends the operation in flight the way Stop does (a model call is aborted and recorded as sent
   * after stop; a tool operation of a round, and a user tool request, is interrupted; a running program's
   * process tree is terminated and the run returned as user cancelled, M11a) and turns Auto off; the run
   * waits for the user and can be resumed.
   */
  async cancel(taskId: string): Promise<Answer<unknown>> { return this.stop(taskId); }

  async resume(taskId: string): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    return this.answer(taskId, await this.runner.start(taskId, root, "resume", engine => engine.resume("user")));
  }

  async exit(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const exitId = body.exitId;
    const known = Object.values(TECHNICAL_PAUSE_EXITS).flat() as string[];
    if (typeof exitId !== "string" || !known.includes(exitId)) {
      const engine = await this.engine(taskId, root);
      const view = await engine.getState();
      const offered = view.machine.kind === "technical_pause" ? view.machine.exits.join(", ") : "none (no technical pause)";
      return rejected(await this.tasks.reject(taskId, "user", { location: "exit: exitId", value: JSON.stringify(exitId) ?? "(missing)", acceptable: `an exit of the current technical pause: ${offered}` }, view.position?.stageId ?? null));
    }
    const exitInput: ExitInput = {};
    if (body.modelId !== undefined) exitInput.modelId = body.modelId as string;
    // M12a part B2 (decision D15): every budget value exit adjust_budget takes is passed on; the engine checks them all at once.
    for (const key of EXIT_BUDGET_FIELDS) if (body[key] !== undefined) exitInput[key] = body[key] as number | null;
    if (body.callId !== undefined) exitInput.callId = body.callId as string;
    if (body.text !== undefined) exitInput.text = body.text as string;
    if (body.declaredAuthorKind !== undefined) exitInput.declaredAuthorKind = body.declaredAuthorKind as string;
    return this.answer(taskId, await this.runner.start(taskId, root, `exit ${exitId}`, engine => engine.executeExit(exitId as PauseExitId, exitInput)));
  }

  async extend(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const view = await this.tasks.state(taskId);
    const callId = body.callId ?? view.openCall?.callId;
    const extended = await this.channel.extend(root, callId, body.additionalSeconds);
    if ("location" in extended) return rejected(await this.tasks.reject(taskId, "user", extended, view.position?.stageId ?? null));
    return { ok: true, value: { timer: extended, view: await this.tasks.view(taskId) } };
  }

  /**
   * M11a (charter 9.3; FP-R08): +30m or +1h for a program run in flight (the existing extension controls); the extension is
   * saved in the run's execution record first and applies once saved. A run that is not running now is refused.
   */
  async extendExecution(taskId: string, execId: unknown, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const view = await this.tasks.state(taskId);
    const extended = this.options.programs ? await this.options.programs.extend(root, execId, body.additionalSeconds)
      : { location: "extend execution: execId", value: JSON.stringify(execId) ?? "(missing)", acceptable: "the id of a program run that is running now (this service runs no programs)" };
    if ("location" in extended) return rejected(await this.tasks.reject(taskId, "user", extended, view.position?.stageId ?? null));
    return { ok: true, value: { execution: extended, view: await this.tasks.view(taskId) } };
  }

  /** M11a (FP-X06): the execution records of the task's program runs, newest first (pure read; a record that cannot be read is listed with why). */
  async executions(taskId: string): Promise<{ executions: (ExecutionRecord | { execId: string; unreadable: string })[] }> {
    await this.root(taskId);
    const store = this.tasks.store(taskId);
    const executions: (ExecutionRecord | { execId: string; unreadable: string })[] = [];
    for (const name of (await store.list(EXECUTIONS_DIRECTORY).catch(() => [] as string[])).filter(item => EXEC_ID_PATTERN.test(item))) {
      try { const record = await store.readOptionalJson<ExecutionRecord>(executionPaths(name).record); if (record) executions.push(record); }
      catch (error) { executions.push({ execId: name, unreadable: errorText(error) }); }
    }
    const at = (item: ExecutionRecord | { execId: string }) => ("registeredAt" in item ? item.registeredAt : "");
    return { executions: executions.sort((a, b) => at(b).localeCompare(at(a))) };
  }

  /** M11a (FP-X06): one execution record (pure read); null when there is none. */
  async execution(taskId: string, execId: string): Promise<ExecutionRecord | null> {
    await this.root(taskId);
    if (!EXEC_ID_PATTERN.test(execId)) return null;
    return this.tasks.store(taskId).readOptionalJson<ExecutionRecord>(executionPaths(execId).record);
  }

  // ---------------------------------------------------------------- hand-over

  async requestPackage(taskId: string, callId: string) { const root = await this.root(taskId); return requestPackageJson(root, callId); }

  /** Imports a manual answer for the call that waits for it, by callId only. */
  async manualResponse(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    return this.answer(taskId, await this.runner.start(taskId, root, "manual answer", engine => engine.importManualAnswer({ callId: body.callId as string, text: body.text as string,
      ...(body.declaredAuthorKind !== undefined ? { declaredAuthorKind: body.declaredAuthorKind as string } : {}) })));
  }

  /** A chat turn: a command, a manual answer for a named call, or free text answered with an inline hint (nothing sent, nothing written). */
  async chat(taskId: string, input: unknown): Promise<Answer<unknown>> {
    await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const turn = chatTurn({ content: body.content, callId: body.callId, declaredAuthorKind: body.declaredAuthorKind });
    if (turn.kind === "redo") return this.redoFromChat(taskId, body, turn.note);
    if (turn.kind === "manual_answer") return this.manualResponse(taskId, { callId: turn.callId, text: turn.text, ...(turn.declaredAuthorKind ? { declaredAuthorKind: turn.declaredAuthorKind } : {}) });
    if (turn.kind === "hint") {
      const view = await this.tasks.view(taskId);
      return { ok: true, value: { handled: "hint", hint: FREE_TEXT_HINT, waitingCallId: view.manualWait?.callId ?? null, view } };
    }
    const modelId = body.modelId ?? body.chairAiModelId;
    switch (turn.command) {
      case "continue": return this.advance(taskId, { modelId }, true);
      case "resume": return this.resume(taskId);
      case "pause": return this.pause(taskId);
      case "stop": return this.stop(taskId);
    }
  }

  /**
   * External data acquisition has a fixed meaning for lightweight tasks: retrieval and acquisition follow
   * the tools a request offers and the run configuration; this endpoint adds no switch. Asking to turn
   * it off is rejected (the parameter cannot be used); asking to keep it on changes nothing.
   */
  async externalData(taskId: string, input: unknown): Promise<Answer<unknown>> {
    await this.writable(taskId);
    const enabled = isRecord(input) ? input.externalDataAcquisitionEnabled ?? input.enabled : undefined;
    if (enabled !== true) return rejected(await this.tasks.reject(taskId, "user", { location: "external-data-acquisition: enabled", value: JSON.stringify(enabled) ?? "(missing)",
      acceptable: "true: in the lightweight flow, retrieval and acquisition follow the tools a request offers and the run configuration; there is no separate switch" }));
    return { ok: true, value: { fixed: true, message: "Retrieval and acquisition follow the tools each request offers and the run configuration; nothing was changed.", view: await this.tasks.view(taskId) } };
  }

  // ---------------------------------------------------------------- files

  async addFile(taskId: string, input: unknown): Promise<Answer<unknown>> {
    await this.writable(taskId);
    const saved = await this.tasks.addFile(taskId, (isRecord(input) ? input : {}) as UploadInput);
    if (hasRejection(saved)) return rejected(saved.rejection);
    return { ok: true, status: 201, value: { file: saved, view: await this.tasks.view(taskId) } };
  }

  async markFileUnused(taskId: string, fileId: string): Promise<Answer<unknown>> {
    await this.writable(taskId);
    const file = await this.tasks.markFileUnused(taskId, fileId);
    if (!file) return { ok: false, status: 404, body: { error: `No registered file ${JSON.stringify(fileId)} in this task.` } };
    return { ok: true, value: { file, view: await this.tasks.view(taskId) } };
  }

  async files(taskId: string) {
    const root = await this.root(taskId);
    const store = this.tasks.store(taskId);
    const deliveries = await this.tasks.deliveries(taskId);
    return {
      userFiles: await readFileRegistry(store).catch(() => []),
      stages: deliveries.map(item => ({ stageId: item.stageId, number: item.number, label: item.label, body: item.record?.bodyPath ?? null, files: item.record?.files ?? [],
        issuesAndRevisions: item.record?.issuesAndRevisions.path ?? null })),
      workspacePath: root,
    };
  }

  /** A file of the task to send as it is saved (pure read): its verified location and size; the route streams it. */
  async fileForDownload(taskId: string, relative: unknown): Promise<{ path: string; absolutePath: string; size: number } | null> {
    await this.root(taskId);
    return this.tasks.taskFileLocation(taskId, relative);
  }

  /** Copy Path: the verified absolute path of a file of the task (pure read). */
  async fileLocation(taskId: string, relative: unknown): Promise<{ path: string; absolutePath: string } | null> {
    await this.root(taskId);
    const file = await this.tasks.taskFileLocation(taskId, relative);
    return file ? { path: file.path, absolutePath: file.absolutePath } : null;
  }

  // ---------------------------------------------------------------- authors, execution, tools

  async authors(taskId: string) { await this.root(taskId); return { snapshot: await this.tasks.readAuthors(taskId), versions: await this.tasks.authorVersions(taskId) }; }

  async saveAuthors(taskId: string, input: unknown): Promise<Answer<unknown>> {
    await this.writable(taskId);
    const saved = await this.tasks.saveAuthors(taskId, isRecord(input) ? input.authors : input);
    if (hasRejection(saved)) return rejected(saved.rejection);
    // An explicit save of a task's authors also sets the defaults for new tasks (the original Save Authors;
    // FP-AU04). Existing tasks keep their snapshots (FP-AU08). The snapshot is saved first; when the
    // defaults cannot be written the answer says so.
    if (this.options.saveDefaultAuthors) {
      try { await this.options.saveDefaultAuthors(saved.authors); }
      catch (error) { throw new PartialSaveError([`the task author snapshot v${saved.version}`], ["the default authors for new tasks"], error); }
    }
    return { ok: true, value: { snapshot: saved, view: await this.tasks.view(taskId) } };
  }

  async executionConfig(taskId: string) { await this.root(taskId); return this.tasks.readExecutionConfig(taskId, true); }

  /**
   * F1 (flow 1.5.0, M287 part B): after a successful save, program execution lists the packages installed in the interpreter the task now
   * uses (PythonTools.recordEnvironment, service/python-environment.json; the python note of every later request reads it and never starts
   * an interpreter). The listing runs here, outside the task's exclusive section (tasks.saveExecutionConfig has left it), and the answer waits
   * for it, so that the task's next request already carries it. A record that cannot be written is reported (task activity); the
   * configuration stays saved and the answer is the same.
   */
  async saveExecutionConfig(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const saved = await this.tasks.saveExecutionConfig(taskId, isRecord(input) ? input : {});
    if (hasRejection(saved)) return rejected(saved.rejection);
    if (this.options.programs?.recordEnvironment) {
      try { await this.options.programs.recordEnvironment(root); }
      catch (error) { await this.report(taskId, root, "the installed packages of the task's Python (service/python-environment.json was not written)", error); }
    }
    return { ok: true, value: await this.tasks.readExecutionConfig(taskId, true) };
  }

  /**
   * A tool request the user makes by hand (provenance: user action). Its parameters are read as leniently
   * as a model's (toolRequests.ts: aliases, clamped values and ignored keys are noted in the record); one
   * that cannot be executed is rejected through the registry with every problem named, and nothing runs.
   * It is executed by this build's executor when the executor carries the tool out (the source tools, M7;
   * program execution, M11a), otherwise recorded as not executed. The files it produces are registered as
   * requested by the user. It never starts or advances the run. Stop and Cancel end it (it is interrupted), and
   * so does its total time limit (runUserTool). When the tool ran but its record cannot be written, the answer
   * says so (UserToolRecordNotSaved): the tool's files are kept, and it is not said that nothing happened.
   */
  async userTool(taskId: string, input: unknown): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    if (typeof body.tool !== "string" || !body.tool.trim() || (body.params !== undefined && !isRecord(body.params)))
      return rejected(await this.tasks.reject(taskId, "user", { location: "tool", value: JSON.stringify({ tool: body.tool, params: body.params }) ?? "(missing)", acceptable: "{\"tool\": a tool name, \"params\": an object}" }));
    const operationId = `user-tool-${randomUUID()}`;
    const params = (body.params as Record<string, unknown> | undefined) ?? {};
    const at = this.tasks.now();
    const executor = this.options.tools;
    const toolName = body.tool.trim();
    const carried = executor ? executor.tools ?? TOOL_NAMES : [];
    const limits = { ...DEFAULT_TOOL_LIMITS, ...this.options.engine?.toolLimits };
    // The tool named (its catalogue name; spellings read as for a model's request).
    const named = checkToolEntries([{ tool: toolName }], TOOL_NAMES, limits)[0].tool;
    if (!executor || (named !== null && !carried.includes(named))) {
      const record: UserToolRecord = { schemaVersion: 1, operationId, at, origin: "user", tool: body.tool, params, status: "not_executed",
        summary: !executor ? "Recorded, not executed: this build has no executor for user tool requests."
          : `Recorded, not executed: this service does not carry out ${named} (its tools are ${carried.join(", ")}).` };
      await this.tasks.recordUserTool(taskId, record);
      return { ok: true, status: 201, value: { operation: record, view: await this.tasks.view(taskId) } };
    }
    const [checked] = checkToolEntries([{ ...params, tool: toolName }], carried, limits);
    if (!checked.executable || !checked.tool)
      return rejected(await this.tasks.reject(taskId, "user", combinedProblem(checked.problems.map(problem => ({ location: `tool request: ${problem.location.replace(/^tool request entry 1(?: \([^)]*\))?,? ?/, "") || "entry"}`,
        value: problem.value, acceptable: problem.acceptable })))));
    const notes = checked.adjustments.map(item => `${item.location.replace(/^tool request entry 1(?: \([^)]*\))?,? ?/, "")}: received ${item.value}; ${item.detail}.`);
    let result: ToolResult;
    try {
      const state = await this.tasks.state(taskId);
      result = await this.runUserTool(executor, { opId: operationId, callId: operationId, stageId: (state.position?.stageId ?? "final_report") as StageId, position: 1,
        tool: checked.tool, params: checked.params, taskRoot: root, requestedBy: "user" });
    } catch (error) { result = { outcome: "failed", summary: `The tool failed: ${error instanceof Error ? error.message : String(error)}` }; }
    const record: UserToolRecord = { schemaVersion: 1, operationId, at, origin: "user", tool: body.tool, params, executed: { tool: checked.tool, ...checked.params },
      ...(notes.length ? { notes } : {}), status: result.outcome, summary: result.summary, ...(result.files ? { files: result.files } : {}), ...(result.limits ? { limits: result.limits } : {}) };
    try {
      if (result.output !== undefined) {
        const outputPath = `${USER_TOOLS_OUTPUT_DIRECTORY}/${operationId}.output.txt`;
        await this.tasks.store(taskId).writeText(outputPath, result.output);
        record.outputPath = outputPath;
        record.outputBytes = Buffer.byteLength(result.output);
      }
      await this.tasks.recordUserTool(taskId, record);
    } catch (error) { throw new UserToolRecordNotSaved(record, error); }
    return { ok: true, status: 201, value: { operation: record, view: await this.tasks.view(taskId) } };
  }

  /**
   * Runs one user tool request with a signal that Stop and Cancel abort (a stop listener of the task, like
   * an operation of the engine; charter 9.3) and a bounded total time (userToolLimitMs). An aborted request
   * may still settle for the stop grace period (a program run: programStopGraceMs, longer than its executor's
   * bounded end); its result is then used as it is. Otherwise it is returned as interrupted, saying why;
   * files it kept before stay in the task with their registration.
   */
  private async runUserTool(executor: ToolExecutor, operation: Omit<ToolOperation, "signal">): Promise<ToolResult> {
    const runtime = taskRuntime(operation.taskRoot);
    const controller = new AbortController();
    // M11a: a program run is bounded by the task's program time limit (tools/python.ts), not by the time limit of a user tool
    // request, and ends at a pause as well as at a stop (its process tree is terminated; charter 9.3).
    const program = operation.tool === "python";
    const limitMs = this.options.userToolLimitMs ?? SOURCE_TOOL_DEFAULTS.userRequestLimitMs;
    const limitText = limitMs >= 60_000 ? `${Math.round(limitMs / 60_000)} min` : `${Math.round(limitMs / 1000)} s`;
    let ended: "stopped" | "paused" | "time_limit" | null = null;
    let signalEnd!: () => void;
    const endedEarly = new Promise<null>(resolve => { signalEnd = () => resolve(null); });
    const end = (why: "stopped" | "paused" | "time_limit") => {
      ended ??= why;
      controller.abort(why === "time_limit" ? new Error(`The user tool request did not end within ${limitText}.`) : userControlAbort(why === "paused" ? "pause" : "stop"));
      signalEnd();
    };
    const stop = () => end("stopped");
    const pause = () => end("paused");
    const timer = program ? undefined : setTimeout(() => end("time_limit"), limitMs);
    runtime.stopListeners.add(stop);
    if (program) runtime.pauseListeners.add(pause);
    const running = (async () => executor.execute({ ...operation, signal: controller.signal }))()
      .then(value => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
    try {
      let settled: { ok: true; value: unknown } | { ok: false; error: unknown } | null = await Promise.race([running, endedEarly]);
      if (settled === null) {
        let grace: NodeJS.Timeout | undefined;
        const stopGraceMs = this.options.engine?.stopGraceMs ?? this.options.engine?.runtime?.stopGraceMs ?? RUNTIME_DEFAULTS.stopGraceMs;
        // M11a review: a program run is waited for longer than its executor's bounded end (toolRounds.ts programStopGraceMs).
        const graceMs = program ? programStopGraceMs(stopGraceMs) : stopGraceMs;
        settled = await Promise.race([running, new Promise<null>(resolve => { grace = setTimeout(() => resolve(null), graceMs); })]).finally(() => clearTimeout(grace));
        if (settled === null && program) {
          return { outcome: "interrupted", summary: `The request was interrupted: the user ${ended === "paused" ? "paused" : "stopped"} the run while it was running, and the program run was not returned within `
            + `${Math.round(graceMs / 1000)} s, the time allowed for ending a program run, so its outcome is not known here. Its execution record (${executionPaths(operation.opId).record}) says how it ended once that is recorded, `
            + "and a file it produced is registered as program output of that run; send it again if it is still needed." };
        }
      }
      const why = ended === "time_limit" ? `it did not end within ${limitText}, the time limit of a user tool request` : `the user ${ended === "paused" ? "paused" : "stopped"} the run while it was running`;
      if (settled === null) return { outcome: "interrupted", summary: `The request was interrupted: ${why}, and it did not end within the stop grace period, so its outcome is not known. Files it kept before stay in the task (list_files shows them); send it again if it is still needed.` };
      if (settled.ok) return checkedResult(settled.value);
      if (ended) return { outcome: "interrupted", summary: `The request was interrupted: ${why} (${errorText(settled.error).replace(/\.+$/, "")}). Files it kept before stay in the task (list_files shows them); send it again if it is still needed.` };
      return { outcome: "failed", summary: `The tool failed: ${errorText(settled.error)}` };
    } finally {
      clearTimeout(timer);
      runtime.stopListeners.delete(stop);
      runtime.pauseListeners.delete(pause);
    }
  }

  // ---------------------------------------------------------------- PDFs and derived presentation

  async pdfStatus(taskId: string, stageId?: string) {
    await this.root(taskId);
    const store = this.tasks.store(taskId);
    const root = this.tasks.root(taskId);
    if (stageId !== undefined) {
      if (!isStageId(stageId)) return null;
      const status = await readPdfStatus(store, stageId).catch((error: unknown) => ({ unreadable: errorText(error) }));
      return { stageId, status: status && "unreadable" in status ? null : status, unreadable: status && "unreadable" in status ? status.unreadable : null,
        job: this.pdf.pending(root, stageId), serviceErrors: this.serviceErrors.forTask(taskId).filter(item => item.stageId === stageId) };
    }
    const errors = this.serviceErrors.forTask(taskId);
    return (await this.tasks.deliveries(taskId)).map(item => ({ stageId: item.stageId, status: item.pdf ?? { status: item.pdfUnreadable ? "unreadable" : "pending", current: null, attempts: [] },
      unreadable: item.pdfUnreadable, job: this.pdf.pending(root, item.stageId), serviceErrors: errors.filter(error => error.stageId === item.stageId) }));
  }

  /** Bytes of one attempt's PDF, TeX or compile log. */
  async pdfFile(taskId: string, stageId: string, attemptId: string, kind: string): Promise<{ bytes: Buffer; contentType: string; name: string } | null> {
    await this.root(taskId);
    if (!isStageId(stageId) || !["pdf", "tex", "log"].includes(kind)) return null;
    const store = this.tasks.store(taskId);
    // M10a part B: an inherited stage's attempts are in inherited/presentations (paths mapped by the view).
    const inherited = (await store.readState().catch(() => null))?.position.inherited?.includes(stageId) ?? false;
    const status = inherited ? await this.tasks.inheritedPdf(taskId, stageId) : await readPdfStatus(store, stageId).catch(() => null);
    const attempt = status?.attempts.find(item => item.attemptId === attemptId);
    const relative = !attempt ? null : kind === "pdf" ? attempt.pdfPath : kind === "tex" ? attempt.texPath : attempt.logPath;
    const directory = inherited ? `inherited/${presentationDirectory(stageId)}` : presentationDirectory(stageId);
    if (!relative || !relative.startsWith(`${directory}/`) || !await store.exists(relative)) return null;
    return { bytes: await store.readBytes(relative), contentType: kind === "pdf" ? "application/pdf" : "text/plain; charset=utf-8", name: relative.split("/").at(-1)! };
  }

  /**
   * Retry (after a failure, or for a stage whose PDF never finished) or regenerate (a new version):
   * compiles again from the saved stage files; never calls a model. While the stage is queued or
   * compiling, the request joins that job; a retry of a stage whose latest PDF is available is
   * refused (regenerate makes a new version). M13a B3: kind manuscript does the same for the manuscript PDF of a manuscript stage whose
   * delivery registered a manuscript (another stage has none: 404); its files are read as they are now (a user's later version, and once
   * the Final Report is delivered a change made outside the application, registered first; decision D6), with the task's author snapshot
   * as it is now for a Markdown manuscript (decision D12: a new snapshot is used only by such a new attempt).
   */
  async renderAgain(taskId: string, stageId: string, reason: "retry" | "regenerate", kind: PdfKind = "reading"): Promise<Answer<unknown>> {
    const root = await this.writable(taskId);
    const deliveries = await this.tasks.deliveries(taskId);
    const what = kind === "reading" ? "reading version" : "manuscript PDF";
    // M10a part B: the reading version of an inherited stage stays as the origin left it (inherited/ is read-only).
    const state = await this.tasks.store(taskId).readState().catch(() => null);
    if (isStageId(stageId) && state?.position.inherited?.includes(stageId))
      return rejected(await this.tasks.reject(taskId, "user", { location: `${kind === "reading" ? "PDF" : "manuscript PDF"} ${reason}: ${stageId}`, value: "an inherited stage of this linked run",
        acceptable: `a stage delivered in this run; an inherited stage keeps the ${what} its origin made (read-only in inherited/)` }, stageId));
    if (!isStageId(stageId) || !deliveries.some(item => item.stageId === stageId))
      return { ok: false, status: 404, body: { error: `Stage ${JSON.stringify(stageId)} has no delivery in this task.` } };
    if (kind === "manuscript" && !await this.registeredManuscriptOf(taskId, stageId))
      return { ok: false, status: 404, body: { error: `Stage ${JSON.stringify(stageId)} registered no manuscript in this task, so it has no manuscript PDF.` } };
    const job = this.pdf.pending(root, stageId, kind);
    const latest = kind === "reading" ? deliveries.find(item => item.stageId === stageId)?.pdf?.status
      : (await readManuscriptPdfStatus(this.tasks.store(taskId), stageId).catch(() => null))?.status;
    if (!job && reason === "retry" && latest === "available")
      return rejected(await this.tasks.reject(taskId, "user", { location: `${kind === "reading" ? "PDF" : "manuscript PDF"} retry: ${stageId}`, value: `the latest ${what} compile of this stage succeeded`,
        acceptable: "retry after a failed compile (or one that never finished); regenerate to make a new version of an available PDF" }, stageId));
    const queued = job ? { ...job, joined: true } : this.pdf.enqueue(root, stageId, reason, kind);
    return { ok: true, status: 202, value: { queued: { stageId, ...(kind === "manuscript" ? { kind } : {}), requested: reason, ...queued }, view: await this.tasks.view(taskId) } };
  }

  /**
   * M13a B3: the manuscript files the delivery of a stage of this run registered (researchRecords.ts registeredManuscript: its manuscript
   * files, or Manuscript Draft's stage body), or null (not a manuscript stage, none registered, the record unreadable). Pure read.
   */
  private async registeredManuscriptOf(taskId: string, stageId: StageId): Promise<string[] | null> {
    if (!isManuscriptStage(stageId)) return null;
    const delivery = await this.tasks.store(taskId).readOptionalJson<DeliveryRecord>(`${stageDirectory(stageId)}/delivery.json`).catch(() => null);
    return delivery ? registeredManuscript({ stageId, body: delivery.bodyPath, manuscriptFiles: Array.isArray(delivery.manuscriptFiles) ? delivery.manuscriptFiles : [] }) : null;
  }

  /**
   * M13a B3: the manuscript PDF of a stage (manuscript/status.json; an inherited stage's as its origin left it, paths in inherited/), with
   * whether the delivery registered a manuscript, the job this process runs for it and the service errors of the stage. null for a stage
   * id that is not one. Pure read.
   */
  async manuscriptPdfStatus(taskId: string, stageId: string) {
    await this.root(taskId);
    if (!isStageId(stageId)) return null;
    const root = this.tasks.root(taskId);
    const read = await this.manuscriptStatusOf(taskId, stageId);
    return { stageId, kind: "manuscript" as const, inherited: read.inherited, registered: read.inherited ? read.status !== null : await this.registeredManuscriptOf(taskId, stageId) !== null,
      status: read.status, unreadable: read.unreadable, job: this.pdf.pending(root, stageId, "manuscript"),
      serviceErrors: this.serviceErrors.forTask(taskId).filter(item => item.stageId === stageId) };
  }

  /** The manuscript PDF status of a stage of this run, or of an inherited stage (inherited/, paths mapped), and its directory. Pure read. */
  private async manuscriptStatusOf(taskId: string, stageId: StageId): Promise<{ inherited: boolean; directory: string; status: PdfStageStatus | null; unreadable: string | null }> {
    const store = this.tasks.store(taskId);
    const inherited = (await store.readState().catch(() => null))?.position.inherited?.includes(stageId) ?? false;
    const directory = inherited ? `inherited/${manuscriptPdfDirectory(stageId)}` : manuscriptPdfDirectory(stageId);
    try {
      const status = inherited ? await this.tasks.inheritedManuscriptPdf(taskId, stageId) : await readManuscriptPdfStatus(store, stageId);
      return { inherited, directory, status, unreadable: null };
    } catch (error) { return { inherited, directory, status: null, unreadable: errorText(error) }; }
  }

  /** The attempt of a stage's manuscript PDF with this id, with the directory its paths are in; null when there is none. Pure read. */
  private async manuscriptAttempt(taskId: string, stageId: string, attemptId: string): Promise<{ stageId: StageId; attempt: PdfAttempt; directory: string } | null> {
    await this.root(taskId);
    if (!isStageId(stageId) || !isManuscriptStage(stageId)) return null;
    const read = await this.manuscriptStatusOf(taskId, stageId);
    const attempt = read.status?.attempts.find(item => item.attemptId === attemptId);
    return attempt ? { stageId, attempt, directory: read.directory } : null;
  }

  /**
   * M13a B3: bytes of one manuscript PDF attempt's PDF, main TeX file, compile log, figure list (figures) or author snapshot copy
   * (author-snapshot). Pure read.
   */
  async manuscriptPdfFile(taskId: string, stageId: string, attemptId: string, kind: string): Promise<{ bytes: Buffer; name: string } | null> {
    if (!["pdf", "tex", "log", "figures", "author-snapshot"].includes(kind)) return null;
    const found = await this.manuscriptAttempt(taskId, stageId, attemptId);
    if (!found) return null;
    const { attempt, directory } = found;
    const folder = `${directory}/${attempt.attemptId}`;
    const relative = kind === "pdf" ? attempt.pdfPath : kind === "tex" ? attempt.texPath : kind === "log" ? attempt.logPath
      : kind === "figures" ? `${folder}/figures.json` : `${folder}/author-snapshot.json`;
    const store = this.tasks.store(taskId);
    if (!relative || !relative.startsWith(`${folder}/`) || !await store.exists(relative).catch(() => false)) return null;
    return { bytes: await store.readBytes(relative), name: relative.split("/").at(-1)! };
  }

  /**
   * M13a B4 (design R10; FP-MS06): the source bundle of one manuscript PDF attempt (render/manuscript/sourceBundle.ts): a ZIP of every
   * byte it compiled with README.txt and manifest.json. A GET, so a pure read (file-handoff.md section 27): changes made outside the
   * application are not registered here (decision D6 names the export among the local actions that register them; the bundle holds the
   * bytes the attempt compiled, which registering would not change). An attempt that compiled nothing answers 409 with why.
   */
  async manuscriptSource(taskId: string, stageId: string, attemptId: string): Promise<Answer<SourceBundle>> {
    const found = await this.manuscriptAttempt(taskId, stageId, attemptId);
    if (!found) return { ok: false, status: 404, body: { error: "No such manuscript PDF attempt." } };
    const bundle = await manuscriptSourceBundle(this.tasks.store(taskId), { taskId, stageId: found.stageId, attempt: found.attempt, directory: found.directory });
    if ("problem" in bundle) return { ok: false, status: 409, body: { error: bundle.problem } };
    return { ok: true, value: bundle };
  }

  /** Selected research materials, not a task backup or an executed reproduction. Pure read. */
  async reproduction(taskId: string): Promise<Answer<ReproductionBundle>> {
    await this.root(taskId);
    const bundle = await reproductionBundle(this.tasks.store(taskId), { taskId });
    if ("problem" in bundle) return { ok: false, status: 409, body: { error: bundle.problem } };
    return { ok: true, value: bundle };
  }

  async stagePresentation(taskId: string, stageId: string) { await this.root(taskId); return this.tasks.stagePresentation(taskId, stageId); }

  async events(taskId: string) { await this.root(taskId); return this.tasks.events(taskId); }
  /** The lines of events.jsonl and activity.jsonl from the given line counts on (a page poll; M6 review). Pure read. */
  async eventsFrom(taskId: string, from: { events: number; activity: number }) { await this.root(taskId); return this.tasks.eventsFrom(taskId, from); }

  /** Every call of the task with its record and file sizes (UI-23 raw records). Pure read. */
  async calls(taskId: string) { await this.root(taskId); return this.tasks.calls(taskId); }

  /** The default authors new tasks start from (UI-16; pure read). */
  async authorDefaults(): Promise<{ authors: AuthorProfile[] }> { return { authors: await this.tasks.defaultAuthors() }; }

  /**
   * Saves the default authors for new tasks without creating or changing any task (UI-16, FP-AU06). No
   * task exists to record a refusal in, so a refusal is answered without a record (as for task creation).
   */
  async saveAuthorDefaults(input: unknown): Promise<Answer<unknown>> {
    const authors = isRecord(input) ? input.authors : undefined;
    const problem = authorProblem(authors, "authors") ?? (isRecord(input) && Object.keys(input).some(key => key !== "authors")
      ? { location: "author-defaults", value: JSON.stringify(Object.keys(input)), acceptable: "an object with authors only" } : null);
    if (problem) return rejected(rejectUnloggedOperation("operation-input-invalid", "user", problem));
    if (!this.options.saveDefaultAuthors) return { ok: false, status: 501, body: { error: "This backend has no store for default authors; nothing was saved." } };
    const cleaned = (authors as Record<string, unknown>[]).map(author => ({ id: String(author.id), name: String(author.name), affiliation: String(author.affiliation),
      address: String(author.address), email: String(author.email), orcid: String(author.orcid), fund: String(author.fund) }));
    try { await this.options.saveDefaultAuthors(cleaned); }
    catch (error) { throw new DefaultAuthorsNotSaved(error); }
    return { ok: true, value: await this.authorDefaults() };
  }

  /**
   * Records a frontend/backend release incompatibility the page saw (plan M6 item 3; UI-02): appended to
   * the task's run/events.jsonl as a technical pause of cause identity_mismatch (scope frontend), so it
   * is counted with the technical conditions; the task's state is not changed. The page sends it with
   * the next request the backend accepts; it is idempotent by recordId (201 recorded, 200 already there).
   */
  async releaseMismatch(taskId: string, input: unknown): Promise<Answer<unknown>> {
    await this.writable(taskId);
    const body = isRecord(input) ? input : {};
    const hex = /^[a-f0-9]{64}$/;
    const problems: InputProblem[] = [];
    const unknown = Object.keys(body).filter(key => !["recordId", "observedAt", "source", "pageRelease", "backendRelease", "operation"].includes(key));
    if (unknown.length) problems.push({ location: `release-mismatch: ${unknown.join(", ")}`, value: JSON.stringify(unknown), acceptable: "recordId, observedAt, source, pageRelease, backendRelease and operation only" });
    if (typeof body.recordId !== "string" || !/^rm-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(body.recordId))
      problems.push({ location: "release-mismatch: recordId", value: shown(body.recordId), acceptable: "rm-<uuid>" });
    if (typeof body.observedAt !== "string" || body.observedAt.length > 40 || !Number.isFinite(Date.parse(body.observedAt)))
      problems.push({ location: "release-mismatch: observedAt", value: shown(body.observedAt), acceptable: "the time the page saw the mismatch, as an ISO date and time" });
    if (body.source !== "write_guard" && body.source !== "handshake")
      problems.push({ location: "release-mismatch: source", value: shown(body.source), acceptable: "write_guard or handshake" });
    if (typeof body.pageRelease !== "string" || !hex.test(body.pageRelease))
      problems.push({ location: "release-mismatch: pageRelease", value: shown(body.pageRelease), acceptable: "the page's release fingerprint (64 hexadecimal digits)" });
    if (body.backendRelease !== undefined && body.backendRelease !== null && (typeof body.backendRelease !== "string" || !hex.test(body.backendRelease)))
      problems.push({ location: "release-mismatch: backendRelease", value: shown(body.backendRelease), acceptable: "the release the backend reported (64 hexadecimal digits), or null" });
    if (body.operation !== undefined && body.operation !== null && (typeof body.operation !== "string" || body.operation.length > 500))
      problems.push({ location: "release-mismatch: operation", value: shown(body.operation), acceptable: "the refused request as text (at most 500 characters), or null" });
    if (problems.length) return rejected(await this.tasks.reject(taskId, "user", combinedProblem(problems)), { problems });
    const { recorded } = await this.tasks.recordReleaseMismatch(taskId, { recordId: body.recordId as string, observedAt: body.observedAt as string,
      source: body.source as "write_guard" | "handshake", pageRelease: body.pageRelease as string, backendRelease: (body.backendRelease as string | null | undefined) ?? null,
      operation: (body.operation as string | null | undefined) ?? null });
    return { ok: true, status: recorded ? 201 : 200, value: { recorded, recordId: body.recordId, counts: (await this.tasks.events(taskId)).countsByClass } };
  }

  /** Whether the service was started (index.ts startup). */
  get isStarted(): boolean { return this.started; }
}

export { TaskNotFound };
export type { OperationOrigin };
