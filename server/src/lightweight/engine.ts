// Lightweight forward engine (implementation plan M2 and M3): task identity, the four machine
// states, the eight technical pause causes with their exits, the call lifecycle, the stage commit
// point, the single advance entry with a per-task lease, pause/stop control and restart recovery
// (engine core one); the lossless splitter and file blocks, tool rounds with lenient parsing and
// the three registry entry kinds, persistent supplementary rounds with the wrap-up request, the
// truncation chain (continuations, one wrap-up, then incomplete_after_wrapup), technical retries
// and the shrink ladder, the revision record, research note versions, the user goal record, the
// anchor and the stop boundary (engine core two); the three material levels, the shrink ladder with
// its three triggers (a length rejection, the transport guard, a declared model limit) and the
// budget, stage history and declared limit that every request states (M4).
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  budgetStatus, currencyForSaving, hardBudgetDetail, NO_DECLARED_PRICES, reachedItems, readModelPrices, readUsage, unrecordedReserveDetail, type BudgetStatus, type ModelPricesReading,
} from "./budget.js";
import { callPaths, CallRecords, newCallId, RESEARCH_NOTE_PATH, type InputInventory } from "./calls.js";
import { combinedProblem, localDefect, rejectOperation, rewriteContent, type OperationRejection } from "./checkRegistry.js";
import { applyDelivery, deliveryPaths, missingDeliveryFiles, writeDelivery, writeRegistry, type DeliveryRecord } from "./commit.js";
import { checkpoint, CONTROL_PATH, defaultControl, readControl, taskRuntime, tryLease, updateControl, type UserControlRequest } from "./control.js";
import { onEditQueue as onEditQueueOf, registerExternalEdits, saveUserEdit, type EditInput, type EditOutcome } from "./edits.js";
import { readRunRecords, RunLog, EVENTS_PATH, type RunEvent } from "./events.js";
import { executionPaths, type ProgramRunRecord } from "./executionRecords.js";
import { buildStamp, checkTaskIdentity, currentBuildIdentity, newTaskIdentity, TASK_ID_PATTERN, type BuildIdentity, type IdentityCheck } from "./identity.js";
import { shapeAtLeast, type MaterialOverrides } from "./materials.js";
import { estimateTokens, NO_DECLARED_LIMITS, readModelLimits, type DeclaredLimit, type ModelLimitsReading } from "./modelLimits.js";
import { readRetentionReleaseWouldShrink, shapeWouldChangeRequest, type RequestContext, type StageIncompletion } from "./request.js";
import {
  INITIAL_RESEARCH_NOTE_VERSION, isManuscriptStage, readUserGoalMeta, USER_GOAL_META_PATH, USER_GOAL_PATH, userGoalAddition, userGoalRecord, type UserGoalInput,
} from "./researchRecords.js";
import { completeRedo, planRedo, redoAvailability, redoPastNoReturn, REDO_INTENT_PATH, resolvePendingRedo, rollBackRedo, type RedoContext, type RedoIntent } from "./redo.js";
import { supersededCalls } from "./redoHistory.js";
import { isReviewStage, readReviewerModel, writeReviewerModel } from "./reviewer.js";
import { reviewModeOf } from "./reviewMode.js";
import { readLinkedRun } from "./linkedRunRecords.js";
import { bindRoundRepair, derivedFileBytes, derivedToolRound, DERIVED_CHECKPOINT_DAMAGE, hasToolCheckpointEvidence, isRepairableRoundError, REBUILD_TOOL_ROUND, rescueDecision, rescueRequest, rescueSha256, type RoundRepairBinding } from "./technicalRescue.js";
import { beginAuthorRetryRescue, beginRescueAttempt, readRescueAttempts, readRescuePolicy, RESCUE_POLICY, RESCUE_POLICY_PATH, rescueAttemptPaths, updateRescueAttempt, rescueCallMatches, type AuthorRetryRescueAttempt, type DerivedRescueAttempt } from "./technicalRescueRecords.js";
import { reconcileRevisionRecord } from "./revisionRecord.js";
import { emptyRounds, readRounds, recordRound, roundOf, roundsUsed, ROUNDS_PATH, stageRounds } from "./rounds.js";
import { runtimeDefaults, type RuntimeDefaults } from "./runtimeDefaults.js";
import { interpretAnswer, wholeAnswerDelivery, type InterpretedAnswer, type ToolRoundAnswer } from "./splitter.js";
import { CALL_ID_PATTERN, initialRunState, nextStageAfter, technicalPause } from "./state.js";
import { carriesRecordsSummary, isStageId, LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "./stages.js";
import { FileRunStore, StorageIoError, type LockedResult, type StoreOptions } from "./store.js";
import { canReadFiles, DEFAULT_TOOL_LIMITS, TOOL_NAMES, type ToolLimits, type ToolName } from "./toolRequests.js";
import {
  checkedResult, programStopGraceMs, readToolOp, readToolRound, toolOutputPath, toolRoundPaths, userControlAbort, writeToolOp, type ToolExecutor, type ToolOpRecord, type ToolResult,
  type ToolRoundRecord,
} from "./toolRounds.js";
import {
  isAuthorNoAnswerEvidence, OutcomeUnknownError, ProviderFailure,
  type AuthorNoAnswerEvidence, type CallChannel, type CallMeta, type CallPlan, type CallStatus, type ControlFile, type LightweightProvider, type LocalNote, type MachineState,
  type OperationOrigin, type PauseExitId, type ProviderAnswer, type RecordsSummaryGenerator, type RequestShape, type RunState, type TechnicalPause, type TechnicalPauseCause,
} from "./types.js";

export interface EngineOptions {
  /** API provider; without one, every call is handed to a manual author. */
  provider?: LightweightProvider;
  /**
   * Service layer (M5): the provider for the model the task selected (control.modelId), or none for
   * the manual channel. When given, it replaces `provider`: the channel and the provider of a call are
   * those of the model selected when the call is prepared and when it is sent.
   */
  providerFor?: (modelId: string | null) => LightweightProvider | undefined;
  modelId?: string;
  build?: BuildIdentity;
  store?: StoreOptions;
  /**
   * Tool executor. With one, requests offer tools (until the stage's rounds are used up or the
   * budget reaches the writing reserve); without one, no request offers tools.
   */
  tools?: ToolExecutor;
  /** Tools offered when tools are offered (default: the tools the executor carries out, else every tool of the catalogue). */
  offeredTools?: readonly ToolName[];
  /** Allowed ranges of numeric tool parameters (run configuration; default DEFAULT_TOOL_LIMITS). */
  toolLimits?: Partial<ToolLimits>;
  /** Runtime defaults of the flow definition, overridden for this run (tests use short retry delays). */
  runtime?: Partial<RuntimeDefaults>;
  /**
   * After a stop, how long the aborted call or tool may still settle before the operation ends and
   * releases the task (default: the runtime default, 1000 ms). An answer that arrives later is saved as received.
   */
  stopGraceMs?: number;
  /**
   * Test seams for local exceptions: on the commit path, at the start of restart recovery, and before
   * a saved answer is split (the degraded delivery after continue_with_limitation does not split).
   */
  hooks?: {
    beforeCommit?: (stageId: StageId) => void | Promise<void>; beforeRecovery?: () => void | Promise<void>; beforeInterpret?: (callId: string) => void | Promise<void>;
    /** M10a: before each numbered step (1-10) of a redo that runs forward (redo.ts). */
    beforeRedoStep?: (step: number) => void | Promise<void>;
    /**
     * Service layer (M5): an operation holds the task (lease and lock) and its parameters were accepted;
     * the stage step starts now, so the service answers that the request started.
     */
    operationStarted?: (operation: string) => void;
  };
  clock?: () => Date;
  /**
   * Model limits the user declared (charter 5, 9.1): the path of app-data/lightweight/model-limits.json
   * (read before every request, so an edit applies to the next one), or its parsed content. Absent,
   * missing or empty: no limit is declared, and materials are adjusted only after an actual length
   * rejection. The runtime model registry's capacity fields are never read.
   */
  modelLimits?: string | ModelLimitsReading;
  /** Material specs replacing those of the flow definition for some stages (tests; materials.ts). */
  materials?: MaterialOverrides;
  /**
   * M11a (charter 7): composes the records summary that the requests of RECORDS_SUMMARY_STAGES carry (the service passes
   * recordsSummary.ts). Given, not imported: the engine's advance and branch modules never import the summary, the
   * provenance registry or the reference matching (importRules.test.ts). Absent: those requests say that no summary could be generated.
   */
  recordsSummary?: RecordsSummaryGenerator;
  /**
   * M12a part B (decisions D13, D14): the model prices the user declared, by which the cost of the API calls is computed when the
   * budget is judged: the path of app-data/lightweight/model-prices.json (read before every request, so a corrected price applies to
   * the next one; the service passes it, M12a part B2), or its parsed content. Absent, missing or empty: no price is declared, so the
   * cost of an API call is not known and a cost budget is not applied (budget.ts). A problem in the file is noted, never a pause.
   */
  modelPrices?: string | ModelPricesReading;
}

export interface EngineView {
  taskId: string;
  machine: MachineState;
  position: RunState["position"] | null;
  openCall: { callId: string; stageId: StageId; status: CallStatus | null; channel: CallChannel | null } | null;
  control: ControlFile;
  busy: boolean;
}

export interface OperationResult { view: EngineView; rejection?: OperationRejection }

/**
 * M10a redo: completed; not_started (nothing was written: a read failed before the intent); rolled_back (a step
 * failed before the point of no return and everything was undone); pending (the intent stays: it is completed, or
 * rolled back, at the next operation or at restart). detail says what happened in words.
 */
export interface RedoOperationResult extends OperationResult {
  redo?: { status: "completed" | "not_started" | "rolled_back" | "pending"; redoId?: string; historyDirectory?: string; detail: string };
}

/** M10a edit: what was saved (or that the content was unchanged). */
export interface EditOperationResult extends OperationResult { edit?: Exclude<EditOutcome, { kind: "problem" }> }

/**
 * The input of an exit. adjust_budget (M12a part B, decision D15): one or more of the budget values of the controls (BUDGET_SETTINGS),
 * each a value or null for none; those given are written together, the others are kept.
 */
export interface ExitInput {
  modelId?: string; requestLimit?: number | null; costLimit?: number | null; timeLimitMs?: number | null;
  writingReserveRequests?: number | null; writingReserveCost?: number | null; writingReserveTimeMs?: number | null;
  callId?: string; text?: string; declaredAuthorKind?: string;
}

/**
 * One pass of the current stage. tolerant: the user chose continue_with_limitation, so unreadable
 * inputs and records are set aside with a note. degradedCall: the user chose continue_with_limitation
 * after a local exception; for this call the request is composed part by part and its answer is
 * delivered whole as the stage body without splitting (charter 4), so a deterministic local error
 * in those steps cannot hold the stage.
 */
interface StepOptions { tolerant?: boolean; degradedCall?: string }
/** StepOptions.degradedCall when no call was open at the local exception: the next call opened is the degraded one. */
const DEGRADED_NEXT_CALL = "(next call)";

type Settled = { ok: true; answer: ProviderAnswer } | { ok: false; error: unknown };
type SettledValue<T> = { ok: true; value: T } | { ok: false; error: unknown };

type DispatchOutcome =
  | { kind: "answer"; meta: CallMeta; answer: ProviderAnswer; stoppedWhileInFlight: boolean }
  | { kind: "failure"; meta: CallMeta; failure: ProviderFailure }
  | { kind: "unknown"; meta: CallMeta; detail: string; partialText: string | null }
  | { kind: "stopped"; meta: CallMeta; partialText: string | null }
  | { kind: "withheld"; meta: CallMeta; request: UserControlRequest };

/** A delivered answer already split by afterReceipt. */
interface PreparedAnswer { chain: CallMeta[]; text: string; interpretation: InterpretedAnswer }

/** Waiting reasons from which Auto starts the next step by itself (M10a part B: a linked run the user turned Auto on for). */
export const AUTO_STARTS_FROM: readonly string[] = ["between_stages", "not_started", "linked_run_created"];

const LATE_ANSWER_ATTEMPTS = 200;
const LATE_ANSWER_RETRY_MS = 50;
const RESUME_WAIT_MS = 5_000;
/** Finish reasons that report a complete answer; M3's transport maps provider values onto these. */
const COMPLETE_FINISH_REASONS = new Set(["stop", "manual", "end_turn", "stop_sequence", "eos", "complete", "completed"]);
/** Finish reasons that report a truncated answer. Any other value is kept as received and noted (charter 7.2). */
const TRUNCATED_FINISH_REASONS = new Set(["length", "max_tokens", "max_output_tokens", "max_completion_tokens", "model_length", "truncated", "incomplete"]);

const describeError = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));
/** Text received before a call's outcome became unknown, when the provider's error carries it. */
const receivedTextOf = (error: unknown): string | null => (error instanceof OutcomeUnknownError && error.receivedText ? error.receivedText : null);
const shown = (value: unknown) => (value === undefined ? "(missing)" : JSON.stringify(value));
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const isNonNegativeLimit = (value: unknown) => value === null || (Number.isSafeInteger(value) && (value as number) >= 0);
/** M12a part B: a cost (budget or writing reserve) is a non-negative finite number, in the currency of the declared model prices, or null. */
const isAmountOrNull = (value: unknown) => value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const MODEL_ID_ACCEPTABLE = "the id of a registered model as non-empty text, or null for the configured model (the manual channel when none is configured)";
/** A model selection: non-empty text, or null for the configured model; otherwise the problem to report. */
function modelIdProblem(modelId: unknown, location = "model selection: modelId"): { location: string; value: string; acceptable: string } | null {
  return modelId === null || (typeof modelId === "string" && modelId.trim()) ? null : { location, value: shown(modelId), acceptable: MODEL_ID_ACCEPTABLE };
}

/**
 * The budget values of the controls (charter 9.2; M12a part B, decisions D9, D10, D13): the hard budgets of requests, cost and active
 * time, and the writing reserve of each. Each is a value or null for none; the run settings and the exit adjust_budget check them with
 * the same rule and wording.
 */
const BUDGET_SETTINGS = [
  { key: "requestLimit", where: "request budget setting", valid: isNonNegativeLimit, acceptable: "a non-negative integer, or null for no hard budget" },
  { key: "costLimit", where: "cost budget setting", valid: isAmountOrNull, acceptable: "a non-negative number in the currency of the declared model prices, or null for no cost budget" },
  { key: "timeLimitMs", where: "time budget setting", valid: isNonNegativeLimit, acceptable: "a non-negative integer number of milliseconds of active time, or null for no time budget" },
  { key: "writingReserveRequests", where: "run configuration", valid: isNonNegativeLimit, acceptable: "a non-negative integer, or null for no writing reserve" },
  { key: "writingReserveCost", where: "run configuration", valid: isAmountOrNull, acceptable: "a non-negative number in the currency of the declared model prices, or null for no writing reserve of cost" },
  { key: "writingReserveTimeMs", where: "run configuration", valid: isNonNegativeLimit, acceptable: "a non-negative integer number of milliseconds, or null for no writing reserve of time" },
] as const;
type BudgetSettingKey = typeof BUDGET_SETTINGS[number]["key"];
type BudgetSettingValues = Partial<Record<BudgetSettingKey, unknown>>;

/** The problem of each budget value given that cannot be used (undefined: not given); location: where each is reported. */
function budgetSettingProblems(input: BudgetSettingValues, location: (setting: typeof BUDGET_SETTINGS[number]) => string): { location: string; value: string; acceptable: string }[] {
  return BUDGET_SETTINGS.filter(setting => input[setting.key] !== undefined && !setting.valid(input[setting.key]))
    .map(setting => ({ location: location(setting), value: shown(input[setting.key]), acceptable: setting.acceptable }));
}

/**
 * Writes the budget values given (undefined: kept) into the controls. M12a review fix batch 2 (findings 9 and 12): a cost value given is
 * kept with currency, the currency the declared prices name as it is given (null: none is declared; also when the value is null), so it is
 * never read in another one (budget.ts costValueCurrency).
 */
function applyBudgetSettings(control: ControlFile, input: BudgetSettingValues, currency: string | null): void {
  for (const { key } of BUDGET_SETTINGS) if (input[key] !== undefined) control[key] = input[key] as number | null;
  if (input.costLimit !== undefined) control.costCurrency = control.costLimit === null ? null : currency;
  if (input.writingReserveCost !== undefined) control.writingReserveCostCurrency = control.writingReserveCost === null ? null : currency;
}

/** Whether a budget change gives a cost value other than null (its currency is then needed). */
const givesCostValue = (input: BudgetSettingValues) => (input.costLimit !== undefined && input.costLimit !== null) || (input.writingReserveCost !== undefined && input.writingReserveCost !== null);

/** Run settings kept in control.json (service layer, M5: PUT run-config; M12a part B: the cost and time budgets and their reserves). */
export interface RunSettingsInput {
  roundCap?: unknown; writingReserveRequests?: unknown; requestLimit?: unknown; costLimit?: unknown; timeLimitMs?: unknown; writingReserveCost?: unknown;
  writingReserveTimeMs?: unknown; modelId?: unknown;
}

/**
 * Every problem of a run-settings change, checked before anything is saved (charter 7.2: one report
 * names every problem found). Empty when every given value can be used.
 */
export function runSettingsProblems(input: RunSettingsInput): { location: string; value: string; acceptable: string }[] {
  const problems: { location: string; value: string; acceptable: string }[] = [];
  if (input.roundCap !== undefined && !isCount(input.roundCap))
    problems.push({ location: "run configuration: roundCap", value: shown(input.roundCap), acceptable: "a non-negative integer (the same cap applies to every stage)" });
  // The writing reserve of requests and the request budget first, as before M12a part B; then the cost and time budgets and their reserves.
  const order: BudgetSettingKey[] = ["writingReserveRequests", "requestLimit", "costLimit", "timeLimitMs", "writingReserveCost", "writingReserveTimeMs"];
  const budget = budgetSettingProblems(input, setting => `${setting.where}: ${setting.key}`);
  problems.push(...order.flatMap(key => budget.filter(problem => problem.location.endsWith(`: ${key}`))));
  const model = input.modelId === undefined ? null : modelIdProblem(input.modelId);
  if (model) problems.push(model);
  return problems;
}
const toolNames = (names: readonly string[] | undefined): ToolName[] => (names ?? []).filter((name): name is ToolName => (TOOL_NAMES as readonly string[]).includes(name));
const guardsFinalReportFollowUp = ({ stageId, channel, plan, offeredTools }:
  Pick<CallMeta, "stageId" | "channel" | "plan"> & { offeredTools?: readonly string[] }): boolean =>
  stageId === "final_report" && channel === "api" && plan?.purpose === "stage" && Boolean(plan.afterToolRound && offeredTools?.length);
const finalReportInputRefusal = (meta: CallMeta | null): meta is CallMeta & { outcomeDetail: string } =>
  Boolean(meta?.outcomeDetail && meta.status === "no_response_confirmed" && meta.notSent && meta.confirmedFailure?.kind === "context_rejected"
    && !meta.history.some(entry => entry.status === "sent") && guardsFinalReportFollowUp(meta));
/** A plan without its resend marker: the stage continues with the same kind of request. */
const freshPlan = (plan: CallPlan | undefined): CallPlan => { const { resendOf: _resend, ...rest } = plan ?? { purpose: "stage" as const }; void _resend; return rest; };
const interrupted = (summary: string): ToolResult => ({ outcome: "interrupted", summary });

/** Local notes are merged by kind and text, so repeating an exit never repeats a note. */
function mergeNotes(existing: readonly LocalNote[], added: readonly LocalNote[]): LocalNote[] {
  const merged = [...existing];
  for (const note of added) if (!merged.some(saved => saved.kind === note.kind && saved.text === note.text)) merged.push(note);
  return merged;
}

async function pathExists(target: string): Promise<boolean> {
  try { await fs.lstat(target); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}

/** Renames the staging directory of a new task to its name; a name that exists is never replaced. */
async function renameStagedTask(staging: string, root: string): Promise<void> {
  const delays = [10, 20, 40, 80, 160, 320, 320];
  for (let attempt = 0; ; attempt++) {
    if (await pathExists(root)) throw new Error("The task directory already exists; refusing to overwrite an existing task.");
    try { await fs.rename(staging, root); return; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (["EEXIST", "ENOTEMPTY"].includes(code)) throw new Error("The task directory already exists; refusing to overwrite an existing task.", { cause: error });
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(code) || attempt >= delays.length) throw error;
      await delay(delays[attempt]);
    }
  }
}

function exitInputProblem(exitId: PauseExitId, input: ExitInput): { location: string; value: string; acceptable: string } | null {
  const nonEmptyText = (value: unknown) => typeof value === "string" && value.trim().length > 0;
  if (exitId === "retry_with_larger_model" && !nonEmptyText(input.modelId))
    return { location: `exit ${exitId}: modelId`, value: shown(input.modelId), acceptable: "the id of the model to use, as non-empty text" };
  if (exitId === "retry_after_config_change" && input.modelId !== undefined && !nonEmptyText(input.modelId))
    return { location: `exit ${exitId}: modelId`, value: shown(input.modelId), acceptable: "no modelId (keep the configured model), or a model id as non-empty text" };
  if (exitId === "adjust_budget") {
    // M12a part B (decision D15): one or more budget values, every problem reported at once.
    if (BUDGET_SETTINGS.every(setting => (input as BudgetSettingValues)[setting.key] === undefined))
      return { location: `exit ${exitId}: budget values`, value: "(none given)", acceptable: `one or more of ${BUDGET_SETTINGS.map(setting => setting.key).join(", ")}, each a value or null for none` };
    const problems = budgetSettingProblems(input, setting => `exit ${exitId}: ${setting.key}`);
    if (problems.length) return combinedProblem(problems);
  }
  if (exitId === "import_manual_answer") return importInputProblem(input, `exit ${exitId}`);
  return null;
}

function importInputProblem(input: { callId?: unknown; text?: unknown; declaredAuthorKind?: unknown } | null | undefined, where: string): { location: string; value: string; acceptable: string } | null {
  if (typeof input?.callId !== "string") return { location: `${where}: callId`, value: shown(input?.callId), acceptable: "the callId shown with the waiting request" };
  if (typeof input.text !== "string") return { location: `${where}: text`, value: shown(input.text), acceptable: "the answer text" };
  if (input.declaredAuthorKind !== undefined && typeof input.declaredAuthorKind !== "string")
    return { location: `${where}: declaredAuthorKind`, value: shown(input.declaredAuthorKind), acceptable: "the declared author kind as text, or no value" };
  return null;
}

export class LightweightEngine {
  readonly root: string;
  readonly taskId: string;
  readonly store: FileRunStore;
  private readonly build: BuildIdentity;
  private readonly log: RunLog;
  private readonly calls: CallRecords;
  /** Restart recovery has completed; until then every operation first runs it again. */
  private recovered = false;
  private identityDefectRecorded = false;
  /**
   * Answers received in this process that are not on disk yet: saving failed, or the answer
   * arrived after a stop had ended the operation. They are saved before anything else; saving
   * them is never a resend.
   */
  private readonly unsavedAnswers = new Map<string, { answer: ProviderAnswer; stoppedWhileInFlight: boolean; endedAt?: string }>();
  /**
   * Tool results produced in this process whose record could not be written (by opId). They are
   * written before anything else of their round, so a completed operation is never reported as
   * interrupted merely because saving its result failed once; it is never run again either. endedAt (M12a part B): when the engine
   * saw the operation return it in this process (none for a result reconciled after a restart).
   */
  private readonly unsavedToolResults = new Map<string, { result: ToolResult; endedAt?: string }>();
  private readonly runtime: RuntimeDefaults;
  private readonly toolLimits: ToolLimits;
  private readonly offeredTools: readonly ToolName[];

  constructor(root: string, private readonly options: EngineOptions = {}) {
    this.root = path.resolve(root);
    this.taskId = path.basename(this.root);
    this.store = new FileRunStore(this.root, options.store);
    this.build = options.build ?? currentBuildIdentity();
    this.log = new RunLog(this.store, () => this.now());
    this.calls = new CallRecords(this.store, () => this.now());
    this.runtime = runtimeDefaults(options.runtime);
    this.toolLimits = { ...DEFAULT_TOOL_LIMITS, ...options.toolLimits };
    this.offeredTools = options.offeredTools ?? options.tools?.tools ?? TOOL_NAMES;
  }

  /**
   * Creates lw-<uuid>/ with its immutable task.json, the user goal record, the initial research note
   * version and an empty registry; the run waits for the user (not started, Auto off). The files are
   * written in a staging directory that is renamed to the task name at the end, so a crash never
   * leaves a partial task under a task name. A task id is only passed by tools and tests; the
   * refusals below guard that caller contract. extraFiles (service layer, M5) are written in the same
   * staging directory: only under service/ or uploads/, or the file registry run/files.jsonl.
   */
  static async createTask(tasksRoot: string, input: {
    taskId?: string; researchNote?: string; userGoal?: UserGoalInput; roundCap?: number; modelId?: string | null; build?: BuildIdentity; store?: StoreOptions; clock?: () => Date;
    extraFiles?: readonly { path: string; content: string | Uint8Array }[];
    /** New-task policy only; absent historical tasks keep their existing behavior. */
    technicalRescue?: boolean;
  } = {}): Promise<string> {
    const taskId = input.taskId ?? `lw-${randomUUID()}`;
    if (!TASK_ID_PATTERN.test(taskId)) throw new Error("A lightweight task id must be lw-<uuid>.");
    if (input.roundCap !== undefined && !isCount(input.roundCap)) throw new Error("A round cap must be a non-negative integer.");
    if (input.modelId !== undefined && input.modelId !== null && (typeof input.modelId !== "string" || !input.modelId.trim())) throw new Error("A model id must be non-empty text or null.");
    for (const file of input.extraFiles ?? [])
      if (!/^(?:service|uploads)\//.test(file.path) && file.path !== "run/files.jsonl") throw new Error("Extra task files go under service/ or uploads/, or are run/files.jsonl.");
    const parent = path.resolve(tasksRoot);
    const root = path.join(parent, taskId);
    if (await pathExists(root)) throw new Error("The task directory already exists; refusing to overwrite an existing task.");
    const staging = path.join(parent, `.${taskId}.creating-${randomUUID()}`);
    const store = new FileRunStore(staging, input.store);
    const now = (input.clock?.() ?? new Date()).toISOString();
    try {
      await store.withLock(async () => {
        await store.writeJson("task.json", newTaskIdentity(taskId, input.build ?? currentBuildIdentity(), now));
        await store.writeJson("control.json", { ...defaultControl(now, input.roundCap), ...(input.modelId !== undefined ? { modelId: input.modelId } : {}) });
        for (const file of input.extraFiles ?? []) await store.writeText(file.path, file.content);
        if (input.technicalRescue === true) await store.writeJson(RESCUE_POLICY_PATH, RESCUE_POLICY);
        const note = input.researchNote ?? "";
        await store.writeText(INITIAL_RESEARCH_NOTE_VERSION, note);
        await store.writeText(RESEARCH_NOTE_PATH, note);
        const goal = userGoalRecord(input.userGoal ?? {}, now);
        await store.writeText(USER_GOAL_PATH, goal.text);
        await store.writeJson(USER_GOAL_META_PATH, goal.meta);
        await store.writeJson(ROUNDS_PATH, emptyRounds());
        await writeRegistry(store, [], LIGHTWEIGHT_STAGES[0].id);
        await store.writeState(initialRunState(now));
      });
      await renameStagedTask(staging, root);
    } catch (error) {
      await fs.rm(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => undefined);
      throw error;
    }
    return root;
  }

  /** Opens a task after a (re)start: restart recovery runs before anything else. */
  static async open(root: string, options: EngineOptions = {}): Promise<LightweightEngine> {
    const engine = new LightweightEngine(root, options);
    await engine.recover();
    return engine;
  }

  private now(): string { return (this.options.clock?.() ?? new Date()).toISOString(); }
  private currentStageId(): Promise<StageId | null> { return this.store.readState().then(state => state.position.stageId, () => null); }

  /**
   * The channel, provider and model id of the model selected now for a call of the stage: control.modelId, else the configured
   * model; in a review stage, the reviewer model the run configuration chose (M11a, charter 8.1), which is never replaced by
   * the author model (a run configuration that cannot be read is a storage failure, reviewer.ts).
   */
  private async selection(stageId: StageId | null): Promise<{ channel: CallChannel; provider: LightweightProvider | undefined; modelId: string; role: "author" | "reviewer" }> {
    const control = await readControl(this.store, this.now());
    const reviewer = isReviewStage(stageId) ? await readReviewerModel(this.store) : null;
    const chosen = reviewer ?? control.modelId;
    const provider = this.options.providerFor ? this.options.providerFor(chosen) : this.options.provider;
    return { channel: provider ? "api" : "manual", provider, modelId: chosen ?? this.options.modelId ?? (provider ? "configured-provider" : "manual"), role: reviewer ? "reviewer" : "author" };
  }

  /**
   * M11a (charter 7): the records summary of a request of the stages that carry it, written beside the request
   * (calls/<callId>/records-summary.md) before the request is composed. A summary that cannot be composed is named as
   * unavailable in the request, never a pause; writing it is a request file like any other (an I/O failure is storage_io).
   */
  private async recordsFor(callId: string, stageId: StageId): Promise<{ summaryPath: string | null; unavailable?: string }> {
    if (!carriesRecordsSummary(stageId)) return { summaryPath: null };
    if (!this.options.recordsSummary) return { summaryPath: null, unavailable: "this engine was started without the records summary" };
    let text: string;
    try { text = await this.options.recordsSummary({ root: this.root, callId, stageId, now: this.now() }); }
    catch (error) {
      await this.log.activityBestEffort({ kind: "records_summary", stageId, detail: `The records summary for call ${callId} could not be composed: ${describeError(error)}. The request names the records by path.` });
      return { summaryPath: null, unavailable: describeError(error) };
    }
    const summaryPath = `${callPaths(callId).dir}/records-summary.md`;
    await this.store.writeCallArtifact(summaryPath, text);
    return { summaryPath };
  }

  /** M11a: what the executor says about the offered tools for this task (program execution: interpreter and limits); never fails the request. */
  private async toolNotes(offered: readonly ToolName[]): Promise<Partial<Record<ToolName, string>>> {
    if (!offered.length || !this.options.tools?.capabilityNotes) return {};
    const notes = await this.options.tools.capabilityNotes(this.root).catch(() => ({} as Partial<Record<ToolName, string>>));
    return Object.fromEntries(Object.entries(notes).filter(([name]) => offered.includes(name as ToolName)));
  }

  /**
   * M12a review (finding 15): the final records of ended program runs the executor could not write yet (settleRecords tried again
   * before this request): the materials give those runs from them, never from the record on disk that has no end yet.
   */
  private async heldRuns(): Promise<readonly ProgramRunRecord[]> {
    return await this.options.tools?.heldExecutionRecords?.(this.root).catch(() => []) ?? [];
  }

  // ---------------------------------------------------------------- reading

  private async readIdentity(): Promise<IdentityCheck> {
    try { return checkTaskIdentity(await this.store.readJson<unknown>("task.json"), this.build.flowId); }
    catch (error) { return { kind: "unreadable", detail: describeError(error) }; }
  }

  private identityPause(identity: Extract<IdentityCheck, { kind: "flow_mismatch" }>): TechnicalPause {
    return technicalPause("identity_mismatch",
      `task.json flowId ${identity.taskFlowId} does not match this engine's flowId ${identity.engineFlowId}. Restart with a build for that flow. `
      + "This engine does not change the task's state, controls, calls or deliveries; it only appends this pause to run/events.jsonl.",
      ["task.json"], { identityScope: "flow" });
  }

  private async describe(state: RunState | null, fallbackMachine?: MachineState): Promise<EngineView> {
    let control: ControlFile;
    let controlFailure: string | null = null;
    try { control = await readControl(this.store, this.now()); }
    catch (error) { control = defaultControl(this.now()); controlFailure = describeError(error); }
    let machine: MachineState = state?.machine ?? fallbackMachine ?? technicalPause("storage_io", "run/state.json cannot be read.", []);
    if (controlFailure && machine.kind !== "technical_pause") machine = technicalPause("storage_io", controlFailure, []);
    const identity = await this.readIdentity();
    if (identity.kind === "flow_mismatch") machine = this.identityPause(identity);
    else if (identity.kind === "unreadable" && state && !state.identityUnverifiedAccepted && machine.kind !== "technical_pause")
      machine = technicalPause("storage_io", `task.json cannot be read: ${identity.detail}`, []);
    const requested = identity.kind === "flow_mismatch" ? null : taskRuntime(this.root).requested ?? (control.request === "none" ? null : control.request);
    if (requested && (machine.kind === "executing" || machine.kind === "waiting_user"))
      machine = { kind: "waiting_user", reason: requested === "pause" ? "user_paused" : "user_stopped" };
    let openCall: EngineView["openCall"] = null;
    if (state?.openCall) {
      const meta = await this.calls.readMeta(state.openCall.callId).catch(() => null);
      openCall = { ...state.openCall, status: meta?.status ?? null, channel: meta?.channel ?? null };
    }
    return { taskId: this.taskId, machine, position: state?.position ?? null, openCall, control, busy: taskRuntime(this.root).leased };
  }

  /** Read-only: never recovers, sends, writes or starts anything. */
  async getState(): Promise<EngineView> {
    let state: RunState | null = null;
    let failure: MachineState | undefined;
    try { state = await this.store.readState(); }
    catch (error) { failure = technicalPause("storage_io", describeError(error), []); }
    return this.describe(state, failure);
  }

  async readRequest(callId: string): Promise<string> { return this.store.readText(callPaths(callId).request); }

  // ---------------------------------------------------------------- identity gate

  /**
   * Every entry that could write the task compares flowId first, before any lease, lock or write.
   * A task of another flow is never changed: no state, control, call, delivery, activity or lock
   * file. The derived identity_mismatch pause is returned, and one line is appended to
   * run/events.jsonl so that pauses stay counted by cause.
   */
  private async foreignFlowGate(operation: string, origin: OperationOrigin, exitId?: PauseExitId): Promise<OperationResult | null> {
    const identity = await this.readIdentity();
    if (identity.kind !== "flow_mismatch") return null;
    const pause = this.identityPause(identity);
    const stageId = await this.currentStageId();
    if (exitId && !pause.exits.includes(exitId)) {
      const rejection = await rejectOperation(this.log, "exit-not-offered", origin, {
        stageId, location: `exit ${exitId}`, value: `the current pause (identity_mismatch) offers ${pause.exits.join(", ")}`, acceptable: `one of: ${pause.exits.join(", ")}`,
      });
      return { view: await this.getState(), rejection };
    }
    await this.log.eventBestEffort({ kind: "technical_pause", class: "technical_condition", cause: "identity_mismatch", stageId, detail: `${operation}: ${pause.detail}` });
    return { view: await this.getState() };
  }

  // ---------------------------------------------------------------- recovery

  /** Restart recovery: Auto off; a call sent without a saved answer becomes unknown; manual waits are kept. */
  async recover(): Promise<void> {
    if (this.recovered) return;
    if (await this.foreignFlowGate("restart recovery", "driver")) return;
    const release = tryLease(this.root, "internal");
    // A live operation of this process holds the task: this is not a restart.
    if (!release) { this.recovered = true; return; }
    try {
      // When another live process holds the lock, recovery runs at this engine's first operation that takes it.
      const locked = await this.store.tryWithLock(() => this.recoverLocked());
      if (locked.acquired) await this.recordLockNotes(locked.lockNotes);
    } catch (error) {
      // The lock could not be taken (I/O): nothing was changed, and the next operation reports storage_io.
      if (!(error instanceof StorageIoError)) throw error;
    } finally { release(); }
  }

  /** Runs recovery under the lock; an I/O failure pauses as storage_io, a local exception is retried once. Recovery stays pending until it succeeds. */
  private async recoverLocked(): Promise<void> {
    const pause = await this.withLocalRetry("restart recovery", async () => { await this.recoverSteps(); return null; }, "Restart recovery could not read or write the task");
    this.recovered = pause === null;
  }

  private async recoverSteps(): Promise<void> {
    // Compared before the lock is taken (foreignFlowGate); a task of another flow is never written.
    if ((await this.readIdentity()).kind === "flow_mismatch") return;
    await this.options.hooks?.beforeRecovery?.();
    const control = await readControl(this.store, this.now());
    if (control.auto) await updateControl(this.store, () => this.now(), next => { next.auto = false; });
    // M10a: a redo interrupted by the stop is completed or rolled back before anything reads the stage position.
    await resolvePendingRedo(this.redoContext());
    let state: RunState;
    try { state = await this.store.readState(); } catch { return; } // the next operation reports storage_io
    let meta = state.openCall ? await this.calls.readMeta(state.openCall.callId) : null;
    if (meta) meta = await this.calls.completeSavedReceipt(meta);
    state = await this.resolveAnsweredUnknown(state, meta);
    let machine = state.machine;
    const rescueInterruption = await this.reconcileRescueRestart(state);
    if (rescueInterruption) machine = technicalPause("storage_io", rescueInterruption, await this.savedFiles(state));
    if (meta?.status === "sent" && meta.channel === "api") {
      const detail = "The engine restarted after this call was sent and before an answer was saved. It is not sent again automatically.";
      meta = await this.calls.setStatus(meta, "unknown", { outcomeDetail: detail });
      machine = technicalPause("call_outcome_unknown", detail, await this.savedFiles(state));
    } else if (meta?.status === "unknown" && machine.kind === "executing") {
      // Interrupted after the call was recorded as unknown and before the pause was written.
      machine = technicalPause("call_outcome_unknown", meta.outcomeDetail ?? `Call ${meta.callId} has an unknown outcome; check it before sending again.`, await this.savedFiles(state));
    } else if (machine.kind === "executing" && finalReportInputRefusal(meta)) {
      machine = technicalPause("context_rejected", meta.outcomeDetail, await this.savedFiles(state));
    }
    // Waiting for a manual answer is a normal state and survives a restart; any other interrupted
    // local work waits for the user's next Continue, which resumes from the saved files.
    const stillAwaitingManual = machine.kind === "executing" && machine.activity === "awaiting_manual" && meta?.status === "sent" && meta.channel === "manual";
    if (machine === state.machine && machine.kind === "executing" && !stillAwaitingManual)
      machine = { kind: "waiting_user", reason: "between_stages" };
    if (machine !== state.machine) {
      await this.store.writeState({ ...state, machine, updatedAt: this.now() });
      if (machine.kind === "technical_pause") await this.recordPause(machine.cause, machine.detail, state.position.stageId);
    }
  }

  /** A call_outcome_unknown pause whose call has a saved answer is resolved: the answer is committed at the next Continue. */
  private async resolveAnsweredUnknown(state: RunState, meta: CallMeta | null): Promise<RunState> {
    if (state.machine.kind !== "technical_pause" || state.machine.cause !== "call_outcome_unknown" || !meta
      || meta.callId !== state.openCall?.callId || meta.status !== "received" || !await this.calls.hasAnswer(meta.callId)) return state;
    const next = await this.setMachine(state, { kind: "waiting_user", reason: "between_stages" });
    await this.log.activityBestEffort({ kind: "outcome_resolved", stageId: state.position.stageId,
      detail: `Call ${meta.callId} has a saved answer; its unknown outcome is resolved and the answer is committed at the next Continue.` });
    return next;
  }

  // ---------------------------------------------------------------- operations

  /**
   * The single advance entry (Continue, Auto, API answers and recovery all come through here). A model
   * selection sent with a Continue (service layer, M5) is applied only once this operation holds the
   * task: a Continue refused as a duplicate advance changes nothing, and a stage that is running keeps
   * the model it runs with.
   */
  async advance(origin: OperationOrigin = "user", options: { modelId?: string } = {}): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("advance", origin);
    if (foreign) return foreign;
    if (options.modelId !== undefined && modelIdProblem(options.modelId)) return this.rejectInput(origin, modelIdProblem(options.modelId)!);
    return this.exclusive(origin, "advance", async () => {
      if (options.modelId !== undefined) await this.selectModelLocked(options.modelId);
      return this.runStage();
    });
  }

  /** Explicit chat 1: one stage, releasing only a boundary already reached. Old advance/Auto/driver semantics stay unchanged. */
  async continueFromChat(options: { modelId?: string } = {}): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("chat continue", "user");
    if (foreign) return foreign;
    if (options.modelId !== undefined && modelIdProblem(options.modelId)) return this.rejectInput("user", modelIdProblem(options.modelId)!);
    return this.exclusive("user", "chat continue", async () => {
      const state = await this.store.readState();
      if (state.machine.kind === "waiting_user" && !["user_paused", "user_stopped"].includes(state.machine.reason)) {
        const reached = state.machine.reason === "stop_boundary" && await this.boundaryHolds(state);
        await updateControl(this.store, () => this.now(), control => { control.auto = false; if (reached) control.stopAfterStageId = null; });
        if (reached) await this.log.activityBestEffort({ kind: "stop_boundary", stageId: state.position.stageId,
          detail: "The user's explicit chat Continue released the reached pause-after boundary and runs one stage with Auto off." });
      }
      if (options.modelId !== undefined) await this.selectModelLocked(options.modelId);
      return this.runStage();
    });
  }

  /** Chat 2 archives and reruns exactly the delivery the page showed, under a single lease. */
  async redoFromChat(expectedDelivery: unknown, note: unknown = null, options: { modelId?: string } = {}): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("chat redo", "user");
    if (foreign) return foreign;
    const expected = expectedDelivery as { stageId?: unknown; deliveredAt?: unknown } | null;
    if (!expected || typeof expected !== "object" || Array.isArray(expected) || Object.keys(expected).some(key => !["stageId", "deliveredAt"].includes(key))
      || !isStageId(expected.stageId) || typeof expected.deliveredAt !== "string" || !expected.deliveredAt)
      return this.rejectInput("user", { location: "chat redo: expectedDelivery", value: shown(expectedDelivery),
        acceptable: "the last delivered stageId and deliveredAt shown by the page; refresh the task before sending 2 again" });
    if (note !== null && (typeof note !== "string" || !note.trim() || note.length > 100_000))
      return this.rejectInput("user", { location: "chat redo: note", value: shown(note), acceptable: "optional revision instructions, at most 100000 characters" });
    if (options.modelId !== undefined && modelIdProblem(options.modelId)) return this.rejectInput("user", modelIdProblem(options.modelId)!);
    const stageId = expected.stageId;
    return this.exclusive("user", "chat redo", async () => {
      const redone = await onEditQueueOf(this.root, async () => {
        const state = await this.store.readState();
        const control = await readControl(this.store, this.now());
        if (control.request !== "none" || (state.machine.kind === "waiting_user" && ["user_paused", "user_stopped"].includes(state.machine.reason)))
          return this.rejectInput("user", { location: "chat redo: control", value: control.request,
            acceptable: "resume the explicit user pause or stop before asking to redo; no delivery has been archived" });
        if (state.position.delivered.at(-1) !== stageId)
          return this.rejectInput("user", { location: "chat redo: expectedDelivery", value: shown(expected), acceptable: "the unchanged most recent delivery; refresh before sending 2 again" });
        const record = await this.store.readJson<DeliveryRecord>(deliveryPaths(stageId).delivery);
        if (record.deliveredAt !== expected.deliveredAt)
          return this.rejectInput("user", { location: "chat redo: expectedDelivery", value: shown(expected), acceptable: "the unchanged delivery time; refresh before sending 2 again" });
        const availability = await redoAvailability(this.store, this.calls, state, stageId);
        if (!availability.available)
          return this.rejectInput("user", { location: "chat redo: stageId", value: `${stageId} (${availability.reason})`,
            acceptable: "the last delivered stage, with no running operation, unknown outcome or next-stage sent call" });
        // This explicit one-stage action disables Auto before the transactional redo. A storage
        // failure must not leave Auto able to resume a partly completed redo without the user.
        await updateControl(this.store, () => this.now(), control => { control.auto = false; });
        return this.redoLocked(stageId, "user", typeof note === "string" ? note : undefined);
      });
      if (redone.rejection || (redone as RedoOperationResult).redo?.status !== "completed") return redone;
      // Start the redone stage without releasing this lease; do not hold the edit queue during model work.
      if (options.modelId !== undefined) await this.selectModelLocked(options.modelId);
      return this.runStage();
    });
  }

  /** Writes the selected model (the caller holds the task, or checked that no operation does). */
  private async selectModelLocked(modelId: string | null): Promise<void> {
    const next = modelId === null ? null : modelId.trim();
    if ((await readControl(this.store, this.now())).modelId === next) return;
    await updateControl(this.store, () => this.now(), control => { control.modelId = next; });
  }

  /**
   * One lease per task in this process, plus the cross-process lock. A resume that arrives while
   * the operation runs is carried out before the lease is released, so it is never lost; it runs as
   * the operation of whoever asked for it (a user resume during an Auto step does not depend on Auto).
   */
  private async exclusive(origin: OperationOrigin, operation: string, action: () => Promise<OperationResult>, recoverFirst = true): Promise<OperationResult> {
    const runtime = taskRuntime(this.root);
    // A short internal step (restart recovery, applying a pause, a stop or a stop boundary, an Auto
    // setting with a model, saving a late answer) is not an advance: it is waited for, bounded, so an
    // operation (an Auto step scheduled just before a boundary change, say) is refused as a duplicate
    // advance only while another operation holds the task. From the last check to taking the lease
    // nothing awaits.
    for (let waited = 0; runtime.leased && runtime.leaseHolder === "internal" && waited < RESUME_WAIT_MS; waited += 10) await delay(10);
    const release = tryLease(this.root);
    if (!release) return this.rejectBusy(origin, operation);
    try {
      let result = await this.underLock(origin, operation, action, recoverFirst);
      while (runtime.resumePending && !result.rejection) {
        const resumeOrigin = runtime.resumeOrigin ?? "user";
        runtime.resumePending = false;
        runtime.resumeOrigin = null;
        const state = await this.store.readState().catch(() => null);
        if (state?.machine.kind !== "waiting_user" || !["user_paused", "user_stopped"].includes(state.machine.reason)) continue;
        result = await this.underLock(resumeOrigin, "resume", () => this.runStage());
      }
      return result;
    } finally {
      runtime.resumePending = false;
      runtime.resumeOrigin = null;
      release();
    }
  }

  private async underLock(origin: OperationOrigin, operation: string, action: () => Promise<OperationResult>, recoverFirst = true): Promise<OperationResult> {
    let locked: LockedResult<OperationResult>;
    try {
      locked = await this.store.tryWithLock(async () => {
        if (recoverFirst && !this.recovered) await this.recoverLocked();
        // An Auto step runs only while Auto is on: restart recovery turns Auto off, and the user may have
        // turned it off after the step was scheduled and before it took the task.
        if (origin === "auto" && !(await readControl(this.store, this.now()).catch(() => null))?.auto) return { view: await this.getState() };
        // M10a: a redo this process could not finish (its intent is pending) is completed or rolled back first.
        await resolvePendingRedo(this.redoContext());
        return action();
      });
    } catch (error) {
      // Taking the lock failed (I/O), or an error escaped every handler below: never a raw exception.
      if (error instanceof StorageIoError) return { view: await this.technicalPauseNow("storage_io", error.message) };
      const detail = `Local exception in ${operation}: ${describeError(error)}`;
      await this.log.activityBestEffort({ kind: "local_exception", stageId: await this.currentStageId(), detail });
      return { view: await this.technicalPauseNow("local_exception", detail) };
    }
    if (!locked.acquired) return this.rejectBusy(origin, operation);
    await this.recordLockNotes(locked.lockNotes);
    return locked.value;
  }

  private async recordLockNotes(notes: readonly string[]): Promise<void> {
    if (!notes.length) return;
    const stageId = await this.currentStageId();
    for (const detail of notes) await this.log.activityBestEffort({ kind: "task_lock", stageId, detail });
  }

  private async rejectBusy(origin: OperationOrigin, operation: string): Promise<OperationResult> {
    const view = await this.getState();
    const stageId = view.position?.stageId ?? null;
    const rejection = await rejectOperation(this.log, "duplicate-advance", origin, {
      stageId,
      location: `${operation} for task ${this.taskId} at stage ${stageId ?? "(none)"}`,
      value: "a second advance while another one holds this task",
      acceptable: "wait until the running operation finishes, then continue if needed",
    });
    return { view, rejection };
  }

  private async rejectInput(origin: OperationOrigin, problem: { location: string; value: string; acceptable: string }): Promise<OperationResult> {
    const rejection = await rejectOperation(this.log, "operation-input-invalid", origin, { stageId: await this.currentStageId(), ...problem });
    return { view: await this.getState(), rejection };
  }

  /**
   * Runs one local step. An I/O failure pauses as storage_io; any other uncaught local error is
   * retried once and then pauses as local_exception, both written to run/activity.jsonl.
   * Returns the pause view, or the step's own result (null: the step finished without a view).
   */
  private async withLocalRetry(label: string, step: () => Promise<EngineView | null>, storagePrefix?: string): Promise<EngineView | null> {
    for (let attempt = 1; ; attempt++) {
      try { return await step(); }
      catch (error) {
        if (error instanceof StorageIoError) return this.technicalPauseNow("storage_io", storagePrefix ? `${storagePrefix}: ${error.message}` : error.message);
        const detail = describeError(error);
        const stageId = await this.currentStageId();
        if (attempt === 1) {
          await this.log.activityBestEffort({ kind: "local_exception_retry", stageId, detail: `Local exception in ${label}; it is retried once: ${detail}` });
          continue;
        }
        await this.log.activityBestEffort({ kind: "local_exception", stageId, detail: `Local exception in ${label} repeated after one retry: ${detail}` });
        return this.technicalPauseNow("local_exception", `Local exception in ${label} repeated after one retry: ${detail}`);
      }
    }
  }

  /** Runs the current stage step; an uncaught local error is retried once before it pauses. */
  private async runStage(options: StepOptions = {}): Promise<OperationResult> {
    this.options.hooks?.operationStarted?.("stage step");
    return { view: (await this.withLocalRetry("the stage step", () => this.stageStep(options)))! };
  }

  private async stageStep(options: StepOptions = {}): Promise<EngineView> {
    let state = await this.store.readState();
    const identity = await this.readIdentity();
    // Compared before the lock is taken (foreignFlowGate); a task of another flow is never written.
    if (identity.kind === "flow_mismatch") return this.describe(state);
    if (identity.kind === "unreadable" && !state.identityUnverifiedAccepted) {
      if (state.machine.kind === "technical_pause") return this.describe(state);
      return this.technicalPauseNow("storage_io", `task.json cannot be read: ${identity.detail}`);
    }
    if (identity.kind === "match" && identity.recordedTaskId !== this.taskId && !this.identityDefectRecorded) {
      const note = await localDefect(this.log, "task-id-directory-mismatch", state.position.stageId,
        `task.json taskId ${identity.recordedTaskId ?? "(missing)"}, directory ${this.taskId}`, this.now());
      state = { ...state, pendingNotes: mergeNotes(state.pendingNotes, [note]), updatedAt: this.now() };
      await this.store.writeState(state);
      this.identityDefectRecorded = true;
    }

    if (state.machine.kind === "flow_complete") return this.describe(state);
    if (state.machine.kind === "technical_pause" && state.machine.cause === "call_outcome_unknown" && state.openCall) {
      // An answer that is saved (or held in this process) settles the unknown outcome.
      let meta = await this.calls.readMeta(state.openCall.callId).catch(() => null);
      if (meta) meta = await this.absorbHeldAnswer(await this.calls.completeSavedReceipt(meta));
      state = await this.resolveAnsweredUnknown(state, meta);
    }
    if (state.machine.kind === "technical_pause") return this.describe(state);
    const requested = await checkpoint(this.store, this.now(), "before_send");
    if (requested) return this.describe(await this.applyUserControl(state, requested));
    const stageId = state.position.stageId;
    if (!stageId) return this.describe(state);
    if (options.tolerant) state = await this.restoreRunRecordsIfUnreadable(await this.restoreResearchNoteIfUnreadable(state));

    const saved = await this.readSavedDelivery(state, stageId, options);
    state = saved.state;
    if (saved.record) return this.describe(await this.commit(state, saved.record, options));

    let meta: CallMeta | null = null;
    if (state.openCall) {
      try { meta = await this.calls.readMeta(state.openCall.callId); }
      catch (error) {
        if (!options.tolerant || !(error instanceof StorageIoError)) throw error;
        state = await this.setAsideOpenCall(state, `its record could not be read (${error.message})`);
      }
    }
    if (meta) meta = await this.calls.completeSavedReceipt(meta);
    if (state.machine.kind === "executing" && finalReportInputRefusal(meta)) {
      await this.finishAuthorRetry(meta, "not_sent");
      return this.technicalPauseNow("context_rejected", meta.outcomeDetail);
    }
    // A call confirmed not delivered is replaced by a new call with the same purpose.
    let nextPlan: CallPlan = { purpose: "stage" };
    if (meta?.status === "no_response_confirmed") { nextPlan = this.planAfterUndelivered(meta); state = { ...state, openCall: null }; meta = null; }
    // The stop boundary holds before the next stage sends anything (every path comes through here).
    if ((!meta || meta.status === "prepared") && await this.boundaryHolds(state)) return this.describe(await this.enterStopBoundary(state));
    if (!state.openCall) state = await this.openNextCall(state, nextPlan);
    else if (!meta || meta.status === "prepared") state = await this.setMachine(state, { kind: "executing", activity: "model_call" });
    const openCall = state.openCall!;
    // continue_with_limitation after a local exception with no call open yet: the call opened now is the degraded one.
    if (options.degradedCall === DEGRADED_NEXT_CALL) options = { ...options, degradedCall: openCall.callId };
    const degraded = options.degradedCall === openCall.callId;
    let checked: BudgetStatus | null = null;
    if (!meta) {
      // M12a part B (decisions D15, D16): the hard budget is checked before anything of the next request is composed or written.
      // Reached, the run pauses as hard_budget and no call is prepared, so the request that is sent after the budget is adjusted
      // states the adjusted budget. Usage is read from the engine's records each time (budget.ts); nothing counts or resets it.
      const budget = await this.budgetNow(stageId);
      if (reachedItems(budget.status).length) return this.technicalPauseNow("hard_budget", hardBudgetDetail(budget.status));
      checked = budget.status;
      // A revision record changed outside the engine is registered first, so the request carries it as the user left it.
      try { await reconcileRevisionRecord(this.store, this.log, stageId, this.now()); }
      catch (error) {
        if (!degraded || error instanceof StorageIoError) throw error;
        state = await this.addNotes(state, [{ kind: "limitation", at: this.now(),
          text: `The revision record could not be checked for changes made outside the engine after a local exception (${describeError(error)}); call ${openCall.callId} carries the ranges registered so far.` }]);
      }
      // M10a: the authoritative files (research note, stage bodies and files) are checked for changes made outside the
      // application here, and only here (while a request is prepared); opening a task and GETs only report them.
      try { await registerExternalEdits(this.store, this.log, state.position.delivered, this.now()); }
      catch (error) {
        if (!degraded || error instanceof StorageIoError) throw error;
        state = await this.addNotes(state, [{ kind: "limitation", at: this.now(),
          text: `The research note and the delivered stage files could not be checked for changes made outside the application after a local exception (${describeError(error)}); call ${openCall.callId} is sent with the files as they are.` }]);
      }
      // M11a: records a tool executor could not write before (a program run's final record, its output registrations) are written first.
      await this.options.tools?.settleRecords?.(this.root).catch(() => undefined);
      const selected = await this.selection(stageId);
      const modelId = selected.modelId;
      const limits = await this.modelLimits();
      // The notes about this composition are written before the call's files (calls.prepare beforeWrite):
      // after a crash or a failed write the call is composed again and the merged notes are not lost.
      const recorded: { walkNote: string | null } = { walkNote: null };
      const context = await this.requestContext(state, openCall.plan ?? { purpose: "stage" }, limits.limits.get(modelId) ?? null, budget.status);
      context.records = await this.recordsFor(openCall.callId, stageId);
      context.toolNotes = await this.toolNotes(context.offeredTools);
      const prepared = await this.calls.prepare({ callId: openCall.callId, state, channel: selected.channel, model: { id: modelId }, modelRole: selected.role,
        stamp: buildStamp(this.build), context,
        tolerateMissingInputs: options.tolerant, degraded,
        beforeWrite: async composed => {
          const guarded = guardsFinalReportFollowUp({ stageId, channel: selected.channel, plan: openCall.plan,
            offeredTools: composed.toolsWithdrawn ? [] : context.offeredTools });
          const notes: LocalNote[] = composed.missing.map(item => ({ kind: "limitation", at: this.now(),
            text: `Input ${item.path} was not included (${item.detail}); ` + (guarded
              ? `request ${openCall.callId} records this omission.` : `call ${openCall.callId} was sent without it and its request says so.`) }));
          // A problem in model-limits.json is a configuration fact, never a pause: the file is read as far as it can be.
          for (const text of limits.problems) notes.push({ kind: "model_limits", at: this.now(), text });
          // Likewise a problem in model-prices.json (M12a part B, decision D13): the prices are read as far as they can be.
          for (const text of budget.priceProblems) notes.push({ kind: "model_prices", at: this.now(), text });
          const walk = composed.limitWalk;
          if (walk && (walk.steps.length || walk.stillOver)) {
            const overLimit = guarded ? ". This Final Report tool follow-up is checked against the declared limit before it can be sent."
              : ", and the request is sent as it is (an estimate never withholds a request).";
            recorded.walkNote = `The local estimate of the request of call ${openCall.callId} was over the input limit declared for model ${walk.modelId} (${walk.declaredInputTokens} tokens): `
              + (walk.steps.length ? `${walk.steps.length} shrink-ladder step${walk.steps.length === 1 ? "" : "s"} arranged how materials are provided (${walk.steps.join(", ")}); ` : "")
              + (walk.stillOver ? `the estimate (${walk.estimatedTokens} tokens) is still over it${overLimit}` : `the estimate is now ${walk.estimatedTokens} tokens.`);
            notes.push({ kind: "declared_limit", at: this.now(), text: recorded.walkNote });
          }
          if (notes.length) state = await this.addNotes(state, notes);
        } });
      meta = prepared.meta;
      if (recorded.walkNote) await this.log.activityBestEffort({ kind: "declared_limit_shrink", stageId, detail: recorded.walkNote });
    }
    meta = await this.absorbHeldAnswer(meta);
    switch (meta.status) {
      case "prepared":
        return this.send(state, meta, options, checked);
      case "sent": {
        if (meta.channel === "manual") return this.describe(await this.setMachine(state, { kind: "executing", activity: "awaiting_manual" }));
        const detail = "The call was sent and no answer was saved. It is not sent again automatically.";
        await this.calls.setStatus(meta, "unknown", { outcomeDetail: detail });
        return this.technicalPauseNow("call_outcome_unknown", detail);
      }
      case "unknown":
      case "sent_after_stop":
        return this.technicalPauseNow("call_outcome_unknown", meta.outcomeDetail ?? `Call ${meta.callId} ended with status ${meta.status}; check it before sending again.`);
      case "received":
        return this.afterReceipt(state, meta, options);
      default:
        throw new Error(`Unexpected call status ${meta.status}.`);
    }
  }

  /** Saves an answer this process holds for the call (saving failed earlier, or it arrived after a stop). */
  private async absorbHeldAnswer(meta: CallMeta): Promise<CallMeta> {
    const held = this.unsavedAnswers.get(meta.callId);
    if (!held) return meta;
    if (await this.calls.hasAnswer(meta.callId)) {
      const saved = await this.calls.completeSavedReceipt(meta);
      this.unsavedAnswers.delete(meta.callId);
      return saved;
    }
    // Recovery may mark this same sent call unknown while its complete answer is still held here.
    if (meta.channel !== "api" || (meta.status !== "sent" && meta.status !== "sent_after_stop" && meta.status !== "unknown")) return meta;
    const saved = await this.calls.saveAnswer(meta, held.answer, { stoppedWhileInFlight: held.stoppedWhileInFlight, endedAt: held.endedAt });
    this.unsavedAnswers.delete(meta.callId);
    return saved;
  }

  /**
   * The saved delivery of the current stage, if any. After continue_with_limitation, a record that
   * cannot be read or applied (unreadable, another stage, listed files missing) is moved aside with
   * a note, and the stage continues from its saved call.
   */
  private async readSavedDelivery(state: RunState, stageId: StageId, options: StepOptions): Promise<{ state: RunState; record: DeliveryRecord | null }> {
    const paths = deliveryPaths(stageId);
    let reason: string;
    try {
      const record = await this.store.readOptionalJson<DeliveryRecord>(paths.delivery);
      if (!record || !options.tolerant) return { state, record };
      const missing = record.stageId === stageId ? await missingDeliveryFiles(this.store, record) : [];
      if (record.stageId === stageId && !missing.length) return { state, record };
      reason = record.stageId !== stageId ? `it names stage ${String(record.stageId)}` : `it lists files that are not on disk: ${missing.join(", ")}`;
    } catch (error) {
      if (!options.tolerant) throw error;
      reason = describeError(error);
    }
    const moved = await this.store.moveAside(paths.delivery, this.now());
    const next = await this.addNotes(state, [{ kind: "limitation", at: this.now(),
      text: `${paths.delivery} could not be applied (${reason}); it was kept as ${moved} and the stage continues from its saved call.` }]);
    await this.log.activityBestEffort({ kind: "limitation", stageId, detail: `${paths.delivery} was moved aside to ${moved}: ${reason}` });
    return { state: next, record: null };
  }

  /** After continue_with_limitation: an unreadable research note is restored from the last delivery (or empty), with a note. */
  private async restoreResearchNoteIfUnreadable(state: RunState): Promise<RunState> {
    let failure: StorageIoError;
    try { await this.store.readText(RESEARCH_NOTE_PATH); return state; }
    catch (error) { if (!(error instanceof StorageIoError)) throw error; failure = error; }
    let restored = "", source = "an empty note (no earlier delivery could be read)";
    const last = state.position.delivered.at(-1);
    if (last) {
      try {
        const record = await this.store.readJson<DeliveryRecord>(deliveryPaths(last).delivery);
        restored = await this.store.readText(record.researchNote.path);
        source = record.researchNote.path;
      } catch { /* keep the empty note */ }
    }
    let kept = "";
    if (await this.store.exists(RESEARCH_NOTE_PATH).catch(() => false)) kept = `; the unreadable file was kept as ${await this.store.moveAside(RESEARCH_NOTE_PATH, this.now())}`;
    await this.store.writeText(RESEARCH_NOTE_PATH, restored);
    return this.addNotes(state, [{ kind: "limitation", at: this.now(),
      text: `${RESEARCH_NOTE_PATH} could not be read (${failure.message}); it was restored from ${source}${kept}.` }]);
  }

  /**
   * After continue_with_limitation: run records that cannot be read are kept aside and replaced.
   * run/rounds.json is rebuilt from the tool-round records in the call directories (a round is counted
   * again from its record, refunded when its record holds a local defect); run/user-goal.json is left
   * out (the research question then counts as not given, so an anchor is kept). Both are noted.
   */
  private async restoreRunRecordsIfUnreadable(state: RunState): Promise<RunState> {
    const notes: LocalNote[] = [];
    try { await readRounds(this.store); }
    catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      const kept = await this.store.moveAside(ROUNDS_PATH, this.now());
      const rebuilt = emptyRounds();
      // Calls of a pass a redo replaced (M10a) are not counted again; their rounds were counted afresh.
      const superseded = await supersededCalls(this.store).catch(() => new Map<string, string>());
      for (const name of (await this.store.list("calls")).filter(item => CALL_ID_PATTERN.test(item) && !superseded.has(item))) {
        const round = await readToolRound(this.store, name).catch(() => null);
        if (!round || !isStageId(round.stageId)) continue;
        const answers = rebuilt.byStage[round.stageId] ??= { answers: [] };
        const executable = round.entries.filter(entry => entry.executable).length;
        const defect = round.entries.flatMap(entry => entry.defects ?? [])[0];
        answers.answers.push({ callId: round.callId, at: round.at, entries: round.entries.length, executable, rejected: round.entries.length - executable,
          refunded: defect ? { checkId: defect.checkId, detail: `call ${round.callId}, ${defect.location}: ${defect.detail}` } : null });
      }
      for (const stage of Object.values(rebuilt.byStage)) stage?.answers.sort((a, b) => a.at.localeCompare(b.at) || a.callId.localeCompare(b.callId));
      await this.store.writeJson(ROUNDS_PATH, rebuilt);
      notes.push({ kind: "limitation", at: this.now(), text: `${ROUNDS_PATH} could not be read (${error.message}); it was kept as ${kept} and rebuilt from the tool-round records of the call directories.` });
    }
    try { await readUserGoalMeta(this.store); }
    catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      const kept = await this.store.moveAside(USER_GOAL_META_PATH, this.now());
      notes.push({ kind: "limitation", at: this.now(), text: `${USER_GOAL_META_PATH} could not be read (${error.message}); it was kept as ${kept}. The user goal record ${USER_GOAL_PATH} is unchanged; without its metadata the research question counts as not given, so the research note of Research Contract is kept as the anchor.` });
    }
    for (const note of notes) await this.log.activityBestEffort({ kind: "limitation", stageId: state.position.stageId, detail: note.text });
    return notes.length ? this.addNotes(state, notes) : state;
  }

  /**
   * The plan of the call that replaces one confirmed not delivered. A call withheld by a pause or stop
   * never reached the provider: its plan is used as it is (a technical retry keeps its number). After
   * a request the provider did not process, the stage continued by a resume or a restart goes on with
   * the next technical retry of the same count (the count is not reset; the wait already passed or
   * was ended by the user). Any other plan starts afresh.
   */
  private planAfterUndelivered(meta: CallMeta): CallPlan {
    const plan = meta.plan ?? { purpose: "stage" as const };
    if (meta.confirmedFailure?.kind === "withheld") return plan;
    if (meta.confirmedFailure?.kind === "not_sent") {
      const attempt = plan.resendOf?.reason === "technical_retry" ? plan.resendOf.attempt : 0;
      if (attempt < this.runtime.technicalRetryDelaysMs.length) return { ...freshPlan(plan), resendOf: { callId: meta.callId, reason: "technical_retry", attempt: attempt + 1 } };
    }
    return freshPlan(plan);
  }

  /** After continue_with_limitation: an open call whose files cannot be read is set aside, and the stage continues with a new call. */
  private async setAsideOpenCall(state: RunState, reason: string): Promise<RunState> {
    const callId = state.openCall!.callId;
    const text = `Call ${callId} was set aside because ${reason}; the stage continues with a new call.`;
    const next: RunState = { ...state, openCall: null, machine: { kind: "waiting_user", reason: "between_stages" },
      pendingNotes: mergeNotes(state.pendingNotes, [{ kind: "limitation", at: this.now(), text }]), updatedAt: this.now() };
    await this.store.writeState(next);
    await this.log.activityBestEffort({ kind: "limitation", stageId: state.position.stageId, detail: text });
    return next;
  }

  private async addNotes(state: RunState, notes: LocalNote[]): Promise<RunState> {
    const pendingNotes = mergeNotes(state.pendingNotes, notes);
    if (pendingNotes.length === state.pendingNotes.length) return state;
    const next = { ...state, pendingNotes, updatedAt: this.now() };
    await this.store.writeState(next);
    return next;
  }

  /**
   * Sends a prepared call. checked: the budget judged when this step prepared it (nothing was sent since); a call prepared earlier (a
   * pause after its preparation, a restart, an older build) is checked again here (M12a part B, decision D16): when a hard budget is
   * reached the run pauses and the call stays prepared, until exit adjust_budget sets it aside and the stage composes it again.
   */
  private async send(state: RunState, prepared: CallMeta, options: StepOptions, checked: BudgetStatus | null = null): Promise<EngineView> {
    let meta = prepared;
    let reservation: AuthorRetryRescueAttempt | undefined;
    // Ordinary calls never depend on an unrelated optional rescue journal. Only the live
    // reservation owner or its already marked replacement may enter this recovery path.
    if (meta.transportRecovery || taskRuntime(this.root).technicalRescueCallId === meta.callId) {
      reservation = (await readRescueAttempts(this.store, meta.stageId)).find((item): item is AuthorRetryRescueAttempt => item.schemaVersion === 3 && item.callId === meta.callId);
      if (!reservation || !rescueCallMatches(reservation, meta)) return this.technicalPauseNow("storage_io", "The scientific replacement does not match its transport rescue reservation.");
      if (!meta.transportRecovery) meta = await this.calls.setStatus(meta, meta.status, { transportRecovery: { attempt: reservation.attempt, blockedCallId: reservation.blockedCallId } });
    }
    const budget = checked ?? (await this.budgetNow(meta.stageId)).status;
    if (reachedItems(budget).length) return this.technicalPauseNow("hard_budget", hardBudgetDetail(budget, meta.callId));
    const requested = await checkpoint(this.store, this.now(), "before_send");
    if (requested) return this.describe(await this.applyUserControl(state, requested));
    // A prepared call was never handed to anyone: it goes through this engine's channel.
    const selected = await this.selection(meta.stageId);
    if (reservation && (selected.channel !== "api" || !selected.provider || selected.modelId !== reservation.failureEvidence.modelId || meta.model.id !== reservation.failureEvidence.modelId))
      return this.technicalPauseNow("provider_unavailable", "The reserved scientific replacement's model changed before transport; no replacement is sent.");
    if (meta.channel !== selected.channel) meta = await this.calls.switchChannel(meta, selected.channel, { id: selected.modelId });
    let requestText: string;
    try { requestText = await this.store.readText(callPaths(meta.callId).request); }
    catch (error) {
      if (!options.tolerant || !(error instanceof StorageIoError)) throw error;
      await this.setAsideOpenCall(state, `its request could not be read (${error.message})`);
      return this.stageStep(options);
    }
    if (reservation) {
      // Recovery preparation and request reads belong to its measured active span. A stale
      // check from before composition cannot authorize this reserved transport handover.
      const fresh = (await this.budgetNow(meta.stageId)).status;
      if (reachedItems(fresh).length) return this.technicalPauseNow("hard_budget", hardBudgetDetail(fresh, meta.callId));
    }
    if (guardsFinalReportFollowUp(meta)) {
      // Compare the exact saved request, including one prepared before restart, before recording a send.
      const limit = (await this.modelLimits()).limits.get(selected.modelId);
      const estimated = limit ? estimateTokens(requestText) : 0;
      if (limit && estimated > limit.inputTokens) {
        const pendingControl = await checkpoint(this.store, this.now(), "before_send");
        if (pendingControl) return this.describe(await this.applyUserControl(state, pendingControl));
        const detail = `Final Report tool follow-up ${meta.callId} exceeded the declared input limit for model ${limit.modelId} after local compaction (${estimated} estimated tokens, limit ${limit.inputTokens}). The request was not sent.`;
        meta = await this.calls.setStatus(meta, "no_response_confirmed", { notSent: true, confirmedFailure: { kind: "context_rejected" },
          outcomeDetail: detail, endedAt: this.now() });
        await this.finishAuthorRetry(meta, "not_sent");
        return this.technicalPauseNow("context_rejected", detail);
      }
    }
    const sentWith = { ...buildStamp(this.build), at: this.now() };
    if (meta.channel === "manual") {
      await this.calls.setStatus(meta, "sent", { sentWith });
      return this.describe(await this.setMachine(state, { kind: "executing", activity: "awaiting_manual" }));
    }
    meta = await this.calls.setStatus(meta, "sent", { sentWith });
    const outcome = await this.dispatch(meta, requestText, selected.provider!);
    // M12a part B (decision D10): the end of the call as this process saw it, written with the record of that end (never after a restart).
    const endedAt = this.now();
    meta = outcome.meta;
    switch (outcome.kind) {
      case "answer":
        try { meta = await this.calls.saveAnswer(meta, outcome.answer, { stoppedWhileInFlight: outcome.stoppedWhileInFlight, endedAt }); }
        catch (error) {
          if (error instanceof StorageIoError) this.unsavedAnswers.set(meta.callId, { answer: outcome.answer, stoppedWhileInFlight: outcome.stoppedWhileInFlight, endedAt });
          throw error;
        }
        await this.finishAuthorRetry(meta, "repaired");
        return this.afterReceipt(state, meta, options);
      case "failure":
        return this.afterConfirmedFailure(state, meta, outcome.failure, options, endedAt);
      case "unknown": {
        const partial = await this.keepPartialAnswer(meta, outcome.partialText);
        const detail = `${outcome.detail}${partial.note}`;
        meta = await this.calls.setStatus(meta, "unknown", { outcomeDetail: detail, endedAt, ...partial.patch });
        await this.finishAuthorRetry(meta, "unknown");
        return this.technicalPauseNow("call_outcome_unknown", detail);
      }
      case "withheld":
        // Known locally: the request never reached the provider. The next Continue prepares a new call (same plan).
        await this.calls.setStatus(meta, "no_response_confirmed", { sentWith: undefined, notSent: true, confirmedFailure: { kind: "withheld" }, outcomeDetail:
          `Not sent: the user ${outcome.request === "pause" ? "paused" : "stopped"} the run after the before-send check and before the request was handed to the provider.` });
        await this.finishAuthorRetry(await this.calls.readMeta(meta.callId) ?? meta, "not_sent");
        return this.describe(await this.applyUserControl(state, outcome.request));
      case "stopped": {
        const partial = await this.keepPartialAnswer(meta, outcome.partialText);
        if (partial.note) meta = await this.calls.setStatus(meta, meta.status, { outcomeDetail: `${meta.outcomeDetail ?? ""}${partial.note}`.trim(), ...partial.patch });
        await this.finishAuthorRetry(meta, "unknown");
        // A resume that arrived meanwhile cleared the stop: the unconfirmed call is checked before any resend.
        const current = await checkpoint(this.store, this.now(), "before_commit");
        if (current) return this.describe(await this.applyUserControl(state, current));
        return this.technicalPauseNow("call_outcome_unknown", meta.outcomeDetail ?? `Call ${meta.callId} was stopped in flight; check it before sending again.`);
      }
    }
  }

  /**
   * Sends one call. Pause lets it finish. Stop aborts it and records sent_after_stop; the call may
   * still settle for stopGraceMs, after which the operation ends and a later answer is saved when
   * it arrives. A pause or stop that is already requested withholds the request: the check and
   * the hand-over to the provider run synchronously, with nothing in between.
   */
  private async dispatch(meta: CallMeta, requestText: string, provider: LightweightProvider): Promise<DispatchOutcome> {
    const runtime = taskRuntime(this.root);
    if (runtime.requested) return { kind: "withheld", meta, request: runtime.requested };
    const controller = new AbortController();
    let signalStop!: () => void;
    const stopped = new Promise<"stopped">(resolve => { signalStop = () => resolve("stopped"); });
    runtime.inFlight = controller;
    runtime.stopListeners.add(signalStop);
    const sending: Promise<Settled> = (async () => provider.send({ callId: meta.callId, stageId: meta.stageId, model: meta.model, requestText, signal: controller.signal }))()
      .then(answer => ({ ok: true as const, answer }), (error: unknown) => ({ ok: false as const, error }));
    try {
      const first = await Promise.race([sending, stopped]);
      if (first === "stopped" || (!first.ok && controller.signal.aborted)) {
        controller.abort(new Error("The user stopped the run."));
        const afterStop = await this.calls.setStatus(meta, "sent_after_stop", {
          outcomeDetail: "The user stopped the run while this call was in flight. Cancellation could not be confirmed; any later answer is saved as received.",
          // M12a part B (decision D10): the stop is the end this process sees; a later answer does not extend the call's active time.
          endedAt: this.now(),
        });
        const settled = first === "stopped" ? await this.settleWithin(sending, this.stopGraceMs) : first;
        if (settled === null) {
          this.saveLateAnswer(afterStop.callId, sending);
          return { kind: "stopped", meta: afterStop, partialText: null };
        }
        return settled.ok ? { kind: "answer", meta: afterStop, answer: settled.answer, stoppedWhileInFlight: true } : { kind: "stopped", meta: afterStop, partialText: receivedTextOf(settled.error) };
      }
      if (first.ok) return { kind: "answer", meta, answer: first.answer, stoppedWhileInFlight: false };
      if (first.error instanceof ProviderFailure) return { kind: "failure", meta, failure: first.error };
      return { kind: "unknown", meta, detail: `The call was sent and its outcome is unknown: ${describeError(first.error)}`, partialText: receivedTextOf(first.error) };
    } finally {
      runtime.inFlight = null;
      runtime.stopListeners.delete(signalStop);
    }
  }

  private get stopGraceMs(): number { return this.options.stopGraceMs ?? this.runtime.stopGraceMs; }

  /**
   * Keeps the text received before a call's outcome became unknown as calls/<callId>/partial-answer.txt
   * (never answer.txt: it is not an answer and is never delivered by itself). The pause lists it among
   * the saved files, so the user can check it before retrying or importing an answer.
   */
  private async keepPartialAnswer(meta: CallMeta, text: string | null): Promise<{ note: string; patch: Partial<CallMeta> }> {
    if (!text) return { note: "", patch: {} };
    const partialPath = callPaths(meta.callId).partial;
    if (!await this.store.exists(partialPath)) await this.store.writeText(partialPath, text);
    return { note: ` The ${text.length} characters received before that are kept as ${partialPath}; they are not delivered.`, patch: { partialAnswerPath: partialPath } };
  }

  private async settleWithin<T>(sending: Promise<T>, ms: number): Promise<T | null> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); });
    try { return await Promise.race([sending, timeout]); }
    finally { clearTimeout(timer); }
  }

  /** A stopped call that answers after the operation ended: the answer is saved as received, into its own call. */
  private saveLateAnswer(callId: string, sending: Promise<Settled>): void {
    void sending.then(async settled => {
      if (!settled.ok) return;
      this.unsavedAnswers.set(callId, { answer: settled.answer, stoppedWhileInFlight: true });
      await this.storeHeldAnswer(callId);
    }).catch(() => undefined);
  }

  /** Saves a held answer as soon as no operation holds the task; if one keeps holding it, a later step saves it. */
  private async storeHeldAnswer(callId: string): Promise<void> {
    let retryNoted = false;
    for (let attempt = 0; attempt < LATE_ANSWER_ATTEMPTS && this.unsavedAnswers.has(callId); attempt++) {
      let savingError: StorageIoError | null = null;
      if (!await pathExists(this.root).catch(() => false)) return;
      const release = tryLease(this.root, "internal");
      if (release) {
        try {
          const locked = await this.store.tryWithLock(async () => {
            const meta = await this.calls.readMeta(callId);
            if (!meta) return false;
            const saved = await this.absorbHeldAnswer(meta);
            const state = await this.store.readState().catch(() => null);
            if (state) await this.resolveAnsweredUnknown(state, saved);
            return saved.status === "received";
          });
          if (locked.acquired) {
            await this.recordLockNotes(locked.lockNotes);
            if (locked.value) await this.log.activityBestEffort({ kind: "late_answer_saved", stageId: await this.currentStageId(),
              detail: `Call ${callId} answered after the user stopped it; the answer was saved as received in its own call directory.` });
            return;
          }
        } catch (error) {
          if (!(error instanceof StorageIoError)) throw error;
          savingError = error;
        } finally { release(); }
      }
      if (savingError && !retryNoted) {
        retryNoted = true;
        await this.log.activityBestEffort({ kind: "late_answer_save_retry", stageId: await this.currentStageId(),
          detail: `Saving the held answer for call ${callId} failed (${savingError.message}); only saving this same answer is retried within the existing ${LATE_ANSWER_ATTEMPTS}-attempt bound, after ${LATE_ANSWER_RETRY_MS} ms. No provider request is sent.` });
      }
      await delay(LATE_ANSWER_RETRY_MS);
    }
  }

  /**
   * A saved answer. A truncated or empty answer enters the truncation chain (charter 7.1): bounded
   * continuations, then one wrap-up request without tools, then incomplete_after_wrapup. A complete
   * answer (every segment joined) is split: a tool round runs its tools and the stage continues with
   * a new request; anything else is delivered.
   */
  private async afterReceipt(state: RunState, meta: CallMeta, options: StepOptions): Promise<EngineView> {
    if (meta.technicalRescue) throw new Error("An auxiliary technical answer cannot enter a scientific delivery chain.");
    const requested = await checkpoint(this.store, this.now(), "before_commit");
    if (requested) return this.describe(await this.applyUserControl(state, requested));
    const resumedRescue = await this.rescueToolRound(state, meta, null, options);
    if (resumedRescue) return resumedRescue;
    let round: ToolRoundRecord | null;
    try { round = await readToolRound(this.store, meta.callId); }
    catch (error) {
      if (isRepairableRoundError(error, meta.callId) && !options.tolerant && await readRescuePolicy(this.store)) {
        // First retry the same local read. Permissions, path failures and disk writes never enter rescue.
        try { round = await readToolRound(this.store, meta.callId); }
        catch (repeated) {
          if (isRepairableRoundError(repeated, meta.callId)) {
            const rescued = await this.rescueToolRound(state, meta, repeated, options);
            if (rescued) return rescued;
          }
          throw repeated;
        }
      } else {
        if (!options.tolerant || !(error instanceof StorageIoError)) throw error;
        // The round record is derived from the saved answer: it is kept aside and derived again (the round is not counted twice).
        const relative = toolRoundPaths(meta.callId).round;
        const kept = await this.store.moveAside(relative, this.now());
        state = await this.addNotes(state, [{ kind: "limitation", at: this.now(), text: `${relative} could not be read (${error.message}); it was kept as ${kept} and derived again from the saved answer.` }]);
        round = null;
      }
    }
    if (round && round.stageId !== meta.stageId && await readRescuePolicy(this.store))
      throw new StorageIoError("read", toolRoundPaths(meta.callId).round, new Error("The saved tool round belongs to a different stage; its identity cannot be repaired."));
    if (!options.tolerant) {
      // An optional damaged policy must not obstruct a healthy checkpoint. Saved schema 1 tasks
      // keep their original scope; schema 2 is installed only when a new task is created.
      const supported = await readRescuePolicy(this.store).then(policy => ({ policy, error: null }), error => ({ policy: null, error }));
      const damage = (supported.policy?.schemaVersion ?? 0) >= 2 || (supported.error && !round)
        ? await this.expandedCheckpointDamage(meta, round) : null;
      if (damage && supported.error) throw supported.error;
      if (damage && (supported.policy?.schemaVersion ?? 0) >= 2) {
        // A second local check precedes the opt-in auxiliary call. First receipts have no checkpoint yet.
        const repeated = await this.expandedCheckpointDamage(meta, await readToolRound(this.store, meta.callId));
        if (repeated) {
          const rescued = await this.rescueToolRound(state, meta, repeated, options);
          if (rescued) return rescued;
          throw repeated;
        }
      }
    }
    // After a local exception and continue_with_limitation, a tool round none of whose operations has
    // started is not run: its answer is delivered whole below (charter 4), so a deterministic local
    // error in registering or running the round cannot hold the stage again.
    const degradedRound = round !== null && options.degradedCall === meta.callId
      && !(await Promise.all(round.entries.map(entry => this.store.exists(toolRoundPaths(meta.callId).op(entry.position))))).some(Boolean);
    if (round && !degradedRound) return this.continueToolRound(state, meta, round, options);
    try { await this.store.readText(callPaths(meta.callId).answer); }
    catch (error) {
      if (!options.tolerant || !(error instanceof StorageIoError)) throw error;
      await this.setAsideOpenCall(state, `its saved answer could not be read (${error.message})`);
      return this.stageStep(options);
    }
    const chain = await this.chainOf(meta);
    const text = await this.spliceText(chain);
    const reason = (meta.receipt?.finishReason ?? "unrecorded").trim().toLowerCase();
    if (!text.trim() || TRUNCATED_FINISH_REASONS.has(reason)) return this.afterIncomplete(state, meta, chain, text.trim() ? `finish reason "${meta.receipt?.finishReason}"` : "empty answer", options);
    const root = chain[0];
    if (options.degradedCall && chain.some(item => item.callId === options.degradedCall))
      return this.deliver(state, meta, false, options, { chain, text, interpretation: wholeAnswerDelivery(text,
        `After a local exception the user chose to continue with a limitation${degradedRound ? " (the tool request block of this answer was not executed)" : ""}`) });
    const offered = toolNames(root.offeredTools);
    await this.options.hooks?.beforeInterpret?.(meta.callId);
    const interpretation = interpretAnswer(text, { toolsOffered: offered.length > 0, wrapUp: Boolean(root.wrapUp), manuscriptStage: isManuscriptStage(state.position.stageId!) });
    if (interpretation.kind === "tool_round") return this.startToolRound(state, meta, chain, interpretation, offered, options);
    return this.deliver(state, meta, false, options, { chain, text, interpretation });
  }

  /** Detect derived-only loss without treating the normal first interpretation as a recovery. */
  private async expandedCheckpointDamage(meta: CallMeta, round: ToolRoundRecord | null): Promise<StorageIoError | null> {
    const chain = await this.chainOf(meta), text = await this.spliceText(chain), root = chain[0];
    const answer = interpretAnswer(text, { toolsOffered: Boolean(root.offeredTools?.length), wrapUp: Boolean(root.wrapUp), manuscriptStage: isManuscriptStage(meta.stageId) });
    if (answer.kind !== "tool_round") return null;
    const paths = toolRoundPaths(meta.callId);
    if (!round) {
      if (roundOf(await readRounds(this.store), meta.stageId, meta.callId) || await hasToolCheckpointEvidence(this.store, meta.callId))
        return new StorageIoError("read", paths.round, new Error(DERIVED_CHECKPOINT_DAMAGE));
      return null;
    }
    const outside = await derivedFileBytes(this.store, paths.outside);
    return outside === null || Buffer.from(outside).toString("utf8") !== answer.outsideText
      ? new StorageIoError("read", paths.outside, new Error(DERIVED_CHECKPOINT_DAMAGE)) : null;
  }

  /** Restart only reconciles receipts; it never dispatches an auxiliary request. */
  private async reconcileRescueRestart(state: RunState): Promise<string | null> {
    if (!state.position.stageId || !await this.store.exists(path.posix.dirname(rescueAttemptPaths(state.position.stageId, 1).record))) return null;
    const pending = (await readRescueAttempts(this.store, state.position.stageId)).filter(item => ["started", "received", "unknown", "interrupted"].includes(item.outcome));
    if (!pending.length || !await readRescuePolicy(this.store)) return null;
    for (let attempt of pending) {
      if (attempt.schemaVersion === 3) {
        let retry = await this.calls.readMeta(attempt.callId);
        if (retry) retry = await this.calls.completeSavedReceipt(retry);
        if (finalReportInputRefusal(retry) && rescueCallMatches(attempt, retry)) {
          await this.finishAuthorRetry(retry, "not_sent");
          continue;
        }
        if (retry?.status === "received" && rescueCallMatches(attempt, retry)) {
          if (attempt.outcome !== "received") attempt = await updateRescueAttempt(this.store, attempt, { outcome: "received", at: this.now(), detail: "The original scientific replacement receipt was reconciled after restart, without another request; the intervening local activity end remains unknown." });
          await updateRescueAttempt(this.store, attempt, { outcome: "repaired", at: this.now(), detail: "A saved scientific answer can continue through the ordinary path; no missing activity end was invented." });
          continue;
        }
        if (retry?.status === "sent") retry = await this.calls.setStatus(retry, "unknown", { outcomeDetail: "The process restarted during a scientific transport recovery. It is not resent automatically." });
        if (attempt.outcome !== "interrupted") await updateRescueAttempt(this.store, attempt, { outcome: "interrupted", at: this.now(), detail: "Transport recovery crossed a restart; the actual local end is unknown and no request is resent." });
        return `Transport recovery ${attempt.attempt} (${attempt.callId}) requires reconciliation (${retry?.status ?? "no call record"}); its activity end is unknown across restart.`;
      }
      let meta = await this.calls.readMeta(attempt.callId);
      if (meta) meta = await this.calls.completeSavedReceipt(meta);
      if (meta?.status === "sent") meta = await this.calls.setStatus(meta, "unknown", { outcomeDetail: "The process restarted during an auxiliary technical call. It is never resent automatically." });
      if (meta?.status === "unknown" || meta?.status === "sent_after_stop") {
        if (attempt.outcome !== "unknown") attempt = await updateRescueAttempt(this.store, attempt, { outcome: "unknown", at: this.now(), detail: `Auxiliary call ${attempt.callId} has an unknown outcome after restart; no request is resent.` });
      } else if (!meta || meta.status === "prepared") {
        if (meta) await this.calls.setStatus(meta, "no_response_confirmed", { notSent: true, confirmedFailure: { kind: "withheld" }, outcomeDetail: "Auxiliary request preparation was interrupted before transport; it is not sent automatically." });
        if (attempt.outcome !== "interrupted") attempt = await updateRescueAttempt(this.store, attempt, { outcome: "interrupted", at: this.now(), detail: `Auxiliary call ${attempt.callId} was interrupted before a reliable receipt; no request is resent.` });
      }
      return `The original derived tool-round checkpoint is preserved. Technical rescue ${attempt.attempt} (${attempt.callId}) requires reconciliation (${meta?.status ?? "no call record"}); no auxiliary request was resent. Its activity end is unknown across restart.`;
    }
    return null;
  }

  /** Task-local opt-in: v1 round corruption; v2 also missing derived round or outside text. */
  private async rescueToolRound(state: RunState, blocked: CallMeta, error: StorageIoError | null, options: StepOptions): Promise<EngineView | null> {
    if (options.tolerant || (!error && !await this.store.exists(path.posix.dirname(rescueAttemptPaths(blocked.stageId, 1).record)))) return null;
    const attempts = await readRescueAttempts(this.store, blocked.stageId);
    let pending = attempts.find(item => ["started", "received", "unknown", "interrupted"].includes(item.outcome));
    const last = attempts.at(-1);
    if (pending?.schemaVersion === 3) return this.technicalPauseNow("storage_io", "A transport recovery reservation needs reconciliation; no derived-record diagnosis is sent.");
    if (!error && !pending && !(last?.blockedCallId === blocked.callId && last.outcome === "verification_failed")) return null;
    const policy = await readRescuePolicy(this.store);
    if (!policy) return null;
    if (state.openCall?.callId !== blocked.callId || state.position.stageId !== blocked.stageId || (await this.readIdentity()).kind !== "match") return null;
    const originalDetail = error?.message ?? pending?.detail ?? "The saved derived tool-round requires technical reconciliation.";
    const pause = (detail: string) => this.technicalPauseNow("storage_io", `${originalDetail} ${detail} Last reliable checkpoint: ${callPaths(blocked.callId).answer}; existing operation records are preserved.`);
    if (pending?.schemaVersion === 2 && policy.schemaVersion < 2) return pause("The saved policy no longer authorizes the pending derived-file recovery; no request or repair is performed.");
    if (last?.blockedCallId === blocked.callId && last.outcome === "verification_failed") return pause("The previous reconstruction failed source verification; the existing manual technical exits remain available and no tool is dispatched automatically.");
    if (pending && pending.blockedCallId !== blocked.callId) return pause(`An unresolved auxiliary call ${pending.callId} belongs to an earlier checkpoint; no new diagnosis is sent.`);
    if (pending) {
      let aux = await this.calls.readMeta(pending.callId);
      if (aux) aux = await this.absorbHeldAnswer(await this.calls.completeSavedReceipt(aux));
      if (!aux || aux.technicalRescue?.blockedCallId !== blocked.callId || aux.technicalRescue.attempt !== pending.attempt || aux.stageId !== blocked.stageId)
        return pause(`Auxiliary call ${pending.callId} cannot be reliably bound; no request is sent.`);
      if (aux.status === "sent") aux = await this.calls.setStatus(aux, "unknown", { outcomeDetail: "An auxiliary call has no saved receipt. It is never resent automatically." });
      if (aux.status !== "received") return pause(`Auxiliary call ${pending.callId} has status ${aux.status}; its result is unresolved and it is never resent automatically.`);
      if (pending.outcome !== "received") pending = await updateRescueAttempt(this.store, pending, { outcome: "received", at: this.now(), detail: "A saved auxiliary receipt was reconciled without another API call." });
      return this.applyRoundRescue(state, blocked, pending, aux, options, false);
    }
    if (!error) return null;
    if (last?.blockedCallId === blocked.callId && ["stopped", "declined", "not_sent", "repaired", "verification_failed"].includes(last.outcome))
      return pause(`Technical rescue previously ended as ${last.outcome}; it made no further progress on this checkpoint, so no new API call is sent.`);
    let diagnosisStartedAt = this.now();
    let binding = await bindRoundRepair(this.store, this.calls, blocked, this.toolLimits, diagnosisStartedAt, policy.schemaVersion >= 2);
    if (!binding) return null;
    for (;;) {
      const control = await checkpoint(this.store, this.now(), "before_send");
      if (control) return this.describe(await this.applyUserControl(state, control));
      const checked = (await this.budgetNow(blocked.stageId)).status;
      if (reachedItems(checked).length) return this.technicalPauseNow("hard_budget", hardBudgetDetail(checked));
      const selected = await this.selection(blocked.stageId);
      if (selected.channel !== "api" || !selected.provider) return pause("No configured API is available for this task-local technical diagnosis.");
      const callId = newCallId();
      let attempt = await beginRescueAttempt(this.store, { stageId: blocked.stageId, blockedCallId: blocked.callId, callId,
        answerSha256: binding.answerSha256, badRoundSha256: binding.badRoundSha256, derivedFiles: binding.derivedFiles, sourceBinding: binding.sourceBinding, detail: originalDetail, at: diagnosisStartedAt });
      if (!attempt) return pause("The stage's three technical rescue attempts are exhausted.");
      const runtime = taskRuntime(this.root);
      runtime.technicalRescueCallId = callId;
      try {
        let aux = await this.calls.prepareTechnicalRescue({ callId, stageId: blocked.stageId, model: { id: selected.modelId }, modelRole: selected.role, stamp: buildStamp(this.build),
          technicalRescue: { attempt: attempt.attempt, blockedCallId: blocked.callId }, requestText: rescueRequest({ blockedCallId: blocked.callId, attempt: attempt.attempt,
            answerSha256: binding.answerSha256, badRoundSha256: binding.badRoundSha256, derivedFiles: binding.derivedFiles }) });
        const beforeSend = await checkpoint(this.store, this.now(), "before_send");
        const budget = (await this.budgetNow(blocked.stageId)).status;
        if (beforeSend || reachedItems(budget).length) {
          await this.calls.setStatus(aux, "no_response_confirmed", { notSent: true, confirmedFailure: { kind: "withheld" } });
          attempt = await updateRescueAttempt(this.store, attempt, { outcome: "not_sent", endedAt: this.now(), at: this.now(), detail: "Auxiliary diagnosis was withheld by user control or the hard budget before transport." });
          if (beforeSend) return this.describe(await this.applyUserControl(state, beforeSend));
          return this.technicalPauseNow("hard_budget", hardBudgetDetail(budget));
        }
        aux = await this.calls.setStatus(aux, "sent", { sentWith: { ...buildStamp(this.build), at: this.now() } });
        const outcome = await this.dispatch(aux, await this.store.readText(callPaths(callId).request), selected.provider);
        const endedAt = this.now();
        aux = outcome.meta;
        if (outcome.kind === "answer") {
          try { aux = await this.calls.saveAnswer(aux, outcome.answer, { endedAt, stoppedWhileInFlight: outcome.stoppedWhileInFlight }); }
          catch (writeError) {
            if (writeError instanceof StorageIoError) this.unsavedAnswers.set(aux.callId, { answer: outcome.answer, stoppedWhileInFlight: outcome.stoppedWhileInFlight, endedAt });
            throw writeError;
          }
          attempt = await updateRescueAttempt(this.store, attempt, { outcome: "received", at: this.now(), detail: "The auxiliary API answer is saved; only the declared action is interpreted." });
          const requested = await checkpoint(this.store, this.now(), "before_commit");
          if (requested || outcome.stoppedWhileInFlight) {
            await updateRescueAttempt(this.store, attempt, { outcome: "stopped", endedAt: this.now(), at: this.now(), detail: "User control withheld the local repair; the raw auxiliary answer is preserved." });
            return this.describe(await this.applyUserControl(state, requested ?? "stop"));
          }
          const result = await this.applyRoundRescue(state, blocked, attempt, aux, options, true);
          if (result) return result;
          diagnosisStartedAt = this.now();
          binding = (await bindRoundRepair(this.store, this.calls, blocked, this.toolLimits, diagnosisStartedAt, policy.schemaVersion >= 2))!;
          if (!binding) return pause("The reliable input binding could no longer be established.");
          continue;
        }
        if (outcome.kind === "failure") {
          const noAnswer = outcome.failure.kind === "author_no_answer";
          if (noAnswer && !await this.authorNoAnswerBound(aux, outcome.failure.options.authorNoAnswer)) {
            await this.calls.setStatus(aux, "unknown", { endedAt, outcomeDetail: "The auxiliary no-answer notification could not be bound; no retry is authorized." });
            await updateRescueAttempt(this.store, attempt, { outcome: "unknown", at: this.now(), endedAt, detail: "The auxiliary failure proof was not reliable." });
            return pause("The auxiliary failure proof was not reliable; no new request is sent.");
          }
          await this.calls.setStatus(aux, "no_response_confirmed", { outcomeDetail: outcome.failure.message, confirmedFailure: { kind: outcome.failure.kind,
            ...(noAnswer ? { authorNoAnswer: outcome.failure.options.authorNoAnswer! } : {}),
            ...(outcome.failure.httpStatus !== undefined ? { httpStatus: outcome.failure.httpStatus } : {}) },
            ...(outcome.failure.options.localRefusal ? { notSent: true, sentWith: undefined } : { endedAt }) });
          const failureDetail = `Auxiliary call ${callId} ended with confirmed ${outcome.failure.kind}${outcome.failure.httpStatus !== undefined ? ` (HTTP ${outcome.failure.httpStatus})` : ""}: ${outcome.failure.message}`;
          const retryDelay = this.runtime.technicalRetryDelaysMs[attempt.attempt - 1];
          const retryable = outcome.failure.kind === "not_sent" || noAnswer && policy.schemaVersion === 3;
          if (retryable && attempt.attempt < 3 && retryDelay !== undefined) {
            // This live attempt owns the wait and its timing. A restart can only reconcile its
            // journal; it cannot recreate this retry path or infer that the wait completed.
            attempt = await updateRescueAttempt(this.store, attempt, { outcome: "started", at: this.now(),
              detail: `${failureDetail} ${noAnswer ? "The cooperative worker is terminal with no accepted answer; processing and usage remain unknown." : "The request is confirmed not sent or not processed."} waiting ${retryDelay} ms before another counted rescue attempt.` });
            await this.log.activityBestEffort({ kind: "technical_retry", stageId: blocked.stageId,
              detail: `Technical rescue ${attempt.attempt} (${callId}) ended ${noAnswer ? "with no accepted answer (processing/usage unknown)" : "as confirmed not sent or not processed"}; waiting ${retryDelay} ms before the next of at most three stage rescue attempts.` });
            const requested = await this.waitUnlessControlled(retryDelay);
            let rebound: RoundRepairBinding | null = null;
            if (!requested) {
              const currentState = await this.store.readState(), currentMeta = await this.calls.readMeta(blocked.callId);
              if (currentMeta && currentState.openCall?.callId === blocked.callId && currentState.position.stageId === blocked.stageId && (await this.readIdentity()).kind === "match")
                rebound = await bindRoundRepair(this.store, this.calls, currentMeta, this.toolLimits, this.now(), policy.schemaVersion >= 2);
            }
            attempt = await updateRescueAttempt(this.store, attempt, { outcome: noAnswer ? "failed_no_answer" : "not_sent", endedAt: this.now(), at: this.now(), detail: failureDetail });
            if (requested) return this.describe(await this.applyUserControl(state, requested));
            if (!rebound || rebound.answerSha256 !== attempt.answerSha256 || rebound.badRoundSha256 !== attempt.badRoundSha256 || JSON.stringify(rebound.derivedFiles) !== JSON.stringify(attempt.derivedFiles) || rebound.sourceBinding !== attempt.sourceBinding)
              return pause(`${failureDetail} The original source binding changed during the retry wait; no further diagnosis is sent.`);
            diagnosisStartedAt = this.now();
            binding = rebound;
            continue;
          }
          await updateRescueAttempt(this.store, attempt, { outcome: noAnswer ? "failed_no_answer" : "not_sent", endedAt: this.now(), at: this.now(), detail: failureDetail });
          return pause(`${failureDetail} ${outcome.failure.kind === "not_sent" && attempt.attempt >= 3 ? "The stage's three technical rescue attempts are exhausted." : "No automatic retry is permitted for this failure or the configured retry allowance is exhausted."}`);
        }
        if (outcome.kind === "withheld") {
          await this.calls.setStatus(aux, "no_response_confirmed", { notSent: true, sentWith: undefined, confirmedFailure: { kind: "withheld" } });
          await updateRescueAttempt(this.store, attempt, { outcome: "not_sent", endedAt: this.now(), at: this.now(), detail: "User control withheld the auxiliary diagnosis before transport." });
          return this.describe(await this.applyUserControl(state, outcome.request));
        }
        const partial = await this.keepPartialAnswer(aux, outcome.partialText);
        await this.calls.setStatus(aux, outcome.kind === "stopped" ? "sent_after_stop" : "unknown", { ...partial.patch, endedAt,
          outcomeDetail: outcome.kind === "unknown" ? outcome.detail : "The user stopped the auxiliary call; its outcome is unresolved." });
        await updateRescueAttempt(this.store, attempt, { outcome: "unknown", endedAt: this.now(), at: this.now(), detail: `Auxiliary call ${callId} has an unknown outcome; it is never resent automatically.` });
        const requested = await checkpoint(this.store, this.now(), "before_commit");
        if (requested) return this.describe(await this.applyUserControl(state, requested));
        return pause(`Auxiliary call ${callId} has an unknown outcome; its journal must be reconciled before any further diagnosis.`);
      } finally { runtime.technicalRescueCallId = null; }
    }
  }

  /** Applies one strict action after verifying every original binding a second time. */
  private async applyRoundRescue(state: RunState, blocked: CallMeta, attempt: DerivedRescueAttempt, aux: CallMeta, options: StepOptions, observedHere: boolean): Promise<EngineView | null> {
    const finish = (outcome: "repaired" | "declined" | "invalid_action" | "verification_failed", detail: string, action?: string) => {
      const at = this.now();
      return updateRescueAttempt(this.store, attempt, { outcome, at, ...(observedHere ? { endedAt: at } : {}), detail, ...(action ? { action } : {}) });
    };
    const decision = rescueDecision(await this.store.readText(callPaths(aux.callId).answer));
    const reason = (aux.receipt?.finishReason ?? "").trim().toLowerCase();
    if (!COMPLETE_FINISH_REASONS.has(reason) || !decision) {
      await finish("invalid_action", "The auxiliary answer was incomplete or did not contain one exact allowlisted action.");
      return null;
    }
    if (decision === "stop") {
      await finish("declined", "The auxiliary diagnosis declined reconstruction.", decision);
      return this.technicalPauseNow("storage_io", `${attempt.detail} Technical rescue declined; the original answer and existing operation checkpoint remain preserved.`);
    }
    const requested = await checkpoint(this.store, this.now(), "before_commit");
    if (requested) return this.describe(await this.applyUserControl(state, requested));
    if (attempt.schemaVersion === 2) return this.applyDerivedCheckpointRescue(blocked, attempt, aux, options, observedHere);
    const currentState = await this.store.readState(), currentMeta = await this.calls.readMeta(blocked.callId);
    let binding: RoundRepairBinding | null = null;
    if (currentMeta && currentState.openCall?.callId === blocked.callId && currentState.position.stageId === blocked.stageId && (await this.readIdentity()).kind === "match")
      binding = await bindRoundRepair(this.store, this.calls, currentMeta, this.toolLimits, this.now());
    const kept = rescueAttemptPaths(attempt.stageId, attempt.attempt).badRound;
    const preserved = await this.store.exists(kept) ? await this.store.readBytes(kept) : null;
    if (!binding || binding.answerSha256 !== attempt.answerSha256 || binding.sourceBinding !== attempt.sourceBinding
      || (binding.badRoundSha256 !== attempt.badRoundSha256 && (!preserved || rescueSha256(preserved) !== attempt.badRoundSha256))) {
      await finish("verification_failed", "The saved answer, operation identities or original corrupt bytes changed; reconstruction was refused.", decision);
      return this.technicalPauseNow("storage_io", `${attempt.detail} Technical rescue verification failed; the original checkpoint is retained.`);
    }
    if (!preserved) await this.store.writeText(kept, binding.badBytes!);
    if (rescueSha256(await this.store.readBytes(kept)) !== attempt.badRoundSha256) throw new StorageIoError("read", kept, new Error("The preserved corrupt round's byte binding changed."));
    attempt = await updateRescueAttempt(this.store, attempt, { outcome: "received", at: this.now(), action: REBUILD_TOOL_ROUND, preservedRoundPath: kept,
      detail: "Original corrupt bytes were archived before replacing the derived record." });
    const beforeInstall = await checkpoint(this.store, this.now(), "before_commit");
    if (beforeInstall) {
      const at = this.now();
      await updateRescueAttempt(this.store, attempt, { outcome: "stopped", at, ...(observedHere ? { endedAt: at } : {}), detail: "User control withheld replacement of the derived record; archived original bytes remain preserved." });
      return this.describe(await this.applyUserControl(currentState, beforeInstall));
    }
    await this.store.writeJson(toolRoundPaths(blocked.callId).round, binding.record);
    const verified = await readToolRound(this.store, blocked.callId);
    const rebound = await bindRoundRepair(this.store, this.calls, currentMeta!, this.toolLimits, this.now());
    if (!verified || JSON.stringify(verified) !== JSON.stringify(binding.record) || !rebound || rebound.sourceBinding !== attempt.sourceBinding) {
      await finish("verification_failed", "The reconstructed record did not pass its original parser and source/operation binding recheck.", decision);
      return this.technicalPauseNow("storage_io", `${attempt.detail} Technical rescue did not verify; no tool was dispatched.`);
    }
    await finish("repaired", "The derived tool round was rebuilt from the unchanged saved answer and verified; completed operations are retained.", decision);
    const noted = await this.addNotes(currentState, [{ kind: "technical_rescue", at: this.now(), text: `Technical rescue ${attempt.attempt} (${aux.callId}) reconstructed the derived tool round of ${blocked.callId}; original corrupt bytes are preserved at ${kept}. This is technical recovery, not scientific validation.` }]);
    return this.continueToolRound(noted, currentMeta!, verified, options);
  }

  /** V2 restores only canonical derived files. Source answers and operation receipts are never rewritten. */
  private async applyDerivedCheckpointRescue(blocked: CallMeta, initial: DerivedRescueAttempt, aux: CallMeta, options: StepOptions, observedHere: boolean): Promise<EngineView> {
    let attempt = initial;
    const finish = (outcome: "repaired" | "verification_failed" | "stopped", detail: string) => {
      const at = this.now();
      return updateRescueAttempt(this.store, attempt, { outcome, at, ...(observedHere ? { endedAt: at } : {}), detail, action: REBUILD_TOOL_ROUND });
    };
    const refuse = async (detail: string) => {
      await finish("verification_failed", detail);
      return this.technicalPauseNow("storage_io", `${attempt.detail} Technical rescue verification failed; original answers and operation records are retained. ${detail}`);
    };
    const currentState = await this.store.readState(), currentMeta = await this.calls.readMeta(blocked.callId);
    const binding = currentMeta && currentState.openCall?.callId === blocked.callId && currentState.position.stageId === blocked.stageId && (await this.readIdentity()).kind === "match"
      ? await bindRoundRepair(this.store, this.calls, currentMeta, this.toolLimits, attempt.startedAt, true) : null;
    if (!binding || binding.answerSha256 !== attempt.answerSha256 || binding.sourceBinding !== attempt.sourceBinding || !binding.derivedFiles || !attempt.derivedFiles)
      return refuse("The saved source or operation binding changed before reconstruction.");
    const paths = rescueAttemptPaths(attempt.stageId, attempt.attempt);
    const archives = { round: paths.badRound, outside: paths.badOutside };
    for (const original of attempt.derivedFiles) {
      const current = binding.derivedFiles.find(item => item.kind === original.kind)!;
      const archived = await derivedFileBytes(this.store, archives[original.kind]);
      if (archived !== null && (original.sha256 === null || rescueSha256(archived) !== original.sha256))
        return refuse("A preserved derived-file snapshot no longer matches its original bytes.");
      // Reconciliation after an interrupted install may find our exact deterministic replacement.
      // Such a replacement is accepted only after the action was durably recorded, with its original
      // bytes still archived (or its original absence explicitly bound by the journal).
      if (current.sha256 !== original.sha256 && !(attempt.action === REBUILD_TOOL_ROUND && original.repair && !current.repair
        && (original.sha256 === null || archived !== null)))
        return refuse("A derived file changed after diagnosis; the bound checkpoint was not replaced.");
      if (original.repair && original.sha256 !== null && archived === null) {
        const bytes = original.kind === "round" ? binding.badBytes : binding.outsideBytes;
        if (bytes === null || rescueSha256(bytes) !== original.sha256) return refuse("The original damaged bytes could not be preserved.");
        await this.store.writeText(archives[original.kind], bytes);
        if (rescueSha256(await this.store.readBytes(archives[original.kind])) !== original.sha256)
          throw new StorageIoError("read", archives[original.kind], new Error("The preserved derived-file byte binding changed."));
      }
    }
    attempt = await updateRescueAttempt(this.store, attempt, { outcome: "received", at: this.now(), action: REBUILD_TOOL_ROUND,
      ...(attempt.derivedFiles.some(item => item.kind === "round" && item.repair && item.sha256 !== null) ? { preservedRoundPath: paths.badRound } : {}),
      ...(attempt.derivedFiles.some(item => item.kind === "outside" && item.repair && item.sha256 !== null) ? { preservedOutsidePath: paths.badOutside } : {}),
      detail: "Existing damaged derived bytes were archived; genuinely missing files remain recorded as absent before reconstruction." });
    const requested = await checkpoint(this.store, this.now(), "before_commit");
    if (requested) {
      await finish("stopped", "User control withheld derived-file reconstruction; source records and archived bytes are retained.");
      return this.describe(await this.applyUserControl(currentState, requested));
    }
    if (binding.derivedFiles.find(item => item.kind === "outside")!.repair)
      await this.store.writeText(toolRoundPaths(blocked.callId).outside, binding.outsideText);
    if (binding.derivedFiles.find(item => item.kind === "round")!.repair)
      await this.store.writeJson(toolRoundPaths(blocked.callId).round, binding.record);
    const verified = await readToolRound(this.store, blocked.callId);
    const rebound = await bindRoundRepair(this.store, this.calls, currentMeta!, this.toolLimits, attempt.startedAt, true);
    if (!verified || !rebound || rebound.answerSha256 !== attempt.answerSha256 || rebound.sourceBinding !== attempt.sourceBinding
      || rebound.derivedFiles?.some(item => item.repair)) return refuse("Reconstructed derived files failed their parser, source, or operation recheck; no tool was dispatched.");
    await finish("repaired", "The missing or damaged derived checkpoint was reconstructed and verified from unchanged saved answers; completed operations are retained.");
    const noted = await this.addNotes(currentState, [{ kind: "technical_rescue", at: this.now(), text: `Technical rescue ${attempt.attempt} (${aux.callId}) restored the canonical derived checkpoint of ${blocked.callId}; original absence and any archived damaged bytes are recorded in ${paths.record}. This is technical recovery, not scientific validation.` }]);
    return this.continueToolRound(noted, currentMeta!, verified, options);
  }

  /** The segments of the answer that ends with this call: the calls it continues, in order. */
  private async chainOf(meta: CallMeta): Promise<CallMeta[]> {
    const chain = [meta];
    for (let current = meta; current.plan?.purpose === "continuation" && current.plan.continues && chain.length <= 64;) {
      const previous = await this.calls.readMeta(current.plan.continues);
      if (previous?.technicalRescue) throw new Error("An auxiliary technical answer cannot be continued as scientific material.");
      if (!previous || chain.some(item => item.callId === previous.callId)) break;
      chain.unshift(previous);
      current = previous;
    }
    return chain;
  }

  /** Joins the segments of an answer in order, nothing removed (registry: continuation-splice). */
  private async spliceText(chain: readonly CallMeta[]): Promise<string> {
    const parts: string[] = [];
    for (const meta of chain) parts.push(await this.store.readText(callPaths(meta.callId).answer));
    return parts.join("");
  }

  private async afterIncomplete(state: RunState, meta: CallMeta, chain: CallMeta[], reason: string, options: StepOptions): Promise<EngineView> {
    const stageId = state.position.stageId!;
    const root = chain[0];
    const continuations = chain.length - 1;
    if (continuations < this.runtime.continuationLimit) {
      await this.log.activityBestEffort({ kind: "continuation", stageId, detail: `The answer of call ${meta.callId} is incomplete (${reason}); continuation ${continuations + 1} of ${this.runtime.continuationLimit} is requested (not a round).` });
      await this.openNextCall(state, { purpose: "continuation", continues: meta.callId,
        ...(meta.plan?.releaseReadRetention ? { releaseReadRetention: true as const } : {}) });
      return this.stageStep(options);
    }
    if (!root.wrapUp) {
      await this.log.activityBestEffort({ kind: "wrap_up", stageId, detail: `The answer of call ${meta.callId} is still incomplete after ${continuations} continuations (${reason}); one wrap-up request without tools is sent.` });
      await this.openNextCall(state, { purpose: "wrapup", wrapUpReason: "incomplete_after_continuations", incompleteAnswerOf: meta.callId,
        ...(meta.plan?.releaseReadRetention ? { releaseReadRetention: true as const } : {}) });
      return this.stageStep(options);
    }
    return this.technicalPauseNow("incomplete_after_wrapup", `The answer to the wrap-up request is still incomplete (${reason}) after ${continuations} continuation${continuations === 1 ? "" : "s"}. `
      + `Every segment is kept: ${chain.map(item => callPaths(item.callId).answer).join(", ")}. Retry the wrap-up, or register the answer as an incomplete delivery.`);
  }

  /** Saves a new call pointer with its plan before any request file, so a restart prepares the same request. */
  private async openNextCall(state: RunState, plan: CallPlan, reservedCallId?: string): Promise<RunState> {
    const next: RunState = { ...state, openCall: { callId: reservedCallId ?? newCallId(), stageId: state.position.stageId!, plan }, machine: { kind: "executing", activity: "model_call" }, updatedAt: this.now() };
    await this.store.writeState(next);
    return next;
  }

  /**
   * What the next request offers: tools until the rounds are used up, as many rounds as the cap were
   * refunded for local defects (charter 6: every stage stays bounded; refunded rounds are never
   * counted, charter 7.1), or the remaining budget of an item is below the part of its writing reserve
   * still kept (M12a part B, decision D8: budget.ts); never in a wrap-up. budget: as judged before this request.
   */
  private async requestContext(state: RunState, plan: CallPlan, declaredLimit: DeclaredLimit | null, budget: BudgetStatus): Promise<RequestContext> {
    const stageId = state.position.stageId!;
    const control = await readControl(this.store, this.now());
    const rounds = await readRounds(this.store);
    const used = roundsUsed(rounds, stageId);
    const refunded = stageRounds(rounds, stageId).filter(round => round.refunded).length;
    const history = await this.stageHistory(stageId, state.requestShape);
    const heldRuns = await this.heldRuns();
    const context: RequestContext = {
      plan, offeredTools: [], withheld: null, roundsUsed: used, roundCap: control.roundCap, answerSoFar: [], continuation: null,
      toolRounds: stageRounds(rounds, stageId).map(round => round.callId),
      budget,
      declaredLimit, ladder: this.runtime.shrinkLadder, lastIncompletion: history.lastIncompletion, shrinkReason: history.shrinkReason,
      ...(this.options.materials ? { materialOverrides: this.options.materials } : {}),
      ...(heldRuns.length ? { heldRuns } : {}),
    };
    const chainEndingAt = async (callId: string | undefined) => {
      const last = callId ? await this.calls.readMeta(callId) : null;
      return last ? this.chainOf(last) : [];
    };
    if (plan.purpose === "continuation") {
      const chain = await chainEndingAt(plan.continues);
      const root = chain[0];
      const last = chain.at(-1);
      context.answerSoFar = chain.map(item => item.callId);
      context.continuation = { number: chain.length, limit: this.runtime.continuationLimit,
        reason: last?.receipt && TRUNCATED_FINISH_REASONS.has(last.receipt.finishReason.trim().toLowerCase()) ? `finish reason "${last.receipt.finishReason}"` : "the answer was empty" };
      context.offeredTools = toolNames(root?.offeredTools);
      // A continuation of a budget_reserve wrap-up gives the figures recorded with its first request (decision D15), never new ones.
      if (!context.offeredTools.length) context.withheld = root?.wrapUp
        ? { reason: root.wrapUp, ...(root.wrapUp === "budget_reserve" ? { detail: root.wrapUpDetail ?? unrecordedReserveDetail(root.callId) } : {}), ...(root.wrapUp === "local_defect_bound" ? { refunded } : {}) }
        : { reason: "no_tools_configured" };
      return context;
    }
    if (plan.purpose === "wrapup") {
      const chain = await chainEndingAt(plan.incompleteAnswerOf);
      context.answerSoFar = chain.map(item => item.callId);
      context.withheld = { reason: plan.wrapUpReason ?? "incomplete_after_continuations", continuations: Math.max(0, chain.length - 1) };
      return context;
    }
    if (!this.options.tools) context.withheld = { reason: "no_tools_configured" };
    else if (used >= control.roundCap) context.withheld = { reason: "rounds_exhausted" };
    else if (refunded >= control.roundCap) context.withheld = { reason: "local_defect_bound", refunded };
    else if (budget.reserveDetail) context.withheld = { reason: "budget_reserve", detail: budget.reserveDetail };
    else context.offeredTools = [...this.offeredTools];
    return context;
  }

  /**
   * M12a part B: the budget as judged now at the run's position (budget.ts), from the controls and the usage of the records, with the
   * problems of the declared prices (noted with the next delivery, never a pause).
   */
  private async budgetNow(stageId: StageId | null): Promise<{ status: BudgetStatus; priceProblems: string[] }> {
    const control = await readControl(this.store, this.now());
    const prices = await this.modelPrices();
    const usage = await readUsage(this.store, prices, { rescueCallId: taskRuntime(this.root).technicalRescueCallId, at: this.now() });
    return { status: budgetStatus({ control, usage, stageId, releaseStages: this.runtime.budget.reserveReleaseStages, at: this.now() }), priceProblems: prices.problems };
  }

  /** The declared model prices (model-prices.json), read before every request; none when the option is absent. */
  private async modelPrices(): Promise<ModelPricesReading> {
    const source = this.options.modelPrices;
    if (source === undefined) return NO_DECLARED_PRICES;
    return typeof source === "string" ? readModelPrices(source) : source;
  }

  /**
   * M12a review fix batch 2 (findings 9 and 12): the currency the declared prices name now, kept with a cost value given now (null: none is
   * declared). A price file that exists and cannot be read is a storage error (budget.ts currencyForSaving): the value is not saved with a
   * currency guessed.
   */
  private async currencyNow(): Promise<string | null> {
    return currencyForSaving(await this.modelPrices());
  }

  /** The declared model limits (model-limits.json), read before every request; none when the option is absent. */
  private async modelLimits(): Promise<ModelLimitsReading> {
    const source = this.options.modelLimits;
    if (source === undefined) return NO_DECLARED_LIMITS;
    return typeof source === "string" ? readModelLimits(source) : source;
  }

  /**
   * What the next request of a stage says about the stage's history (charter 5): how its last settled
   * call ended when that call did not complete (a length rejection, a request not processed, an unknown
   * outcome, a truncated answer), and why the request shape is not full. Facts from the call records only:
   * the kind of failure, an HTTP status, the exit chosen, a finish reason. The provider's own error text
   * (outcomeDetail) stays in the call record and the pause detail; it is never forwarded to a model,
   * since a provider or gateway may echo the credential in it.
   */
  private async stageHistory(stageId: StageId, shape: RequestShape): Promise<{ lastIncompletion: StageIncompletion | null; shrinkReason: string | null }> {
    const calls = (await this.calls.stageCalls(stageId)).filter(meta => meta.status !== "prepared");
    const last = calls.at(-1) ?? null;
    let lastIncompletion: StageIncompletion | null = null;
    if (last) {
      const httpStatus = last.confirmedFailure?.httpStatus;
      if (last.status === "no_response_confirmed") {
        const kind = last.confirmedFailure?.kind;
        lastIncompletion = kind === "context_rejected" ? { kind: "rejected_for_length", callId: last.callId, ...(httpStatus !== undefined ? { httpStatus } : {}), ...(last.notSent ? { transportGuard: true } : {}) }
          : kind === "withheld" ? { kind: "not_sent", callId: last.callId }
            : kind === "author_no_answer" ? { kind: "author_no_answer", callId: last.callId }
            : { kind: "not_processed", callId: last.callId, ...(httpStatus !== undefined ? { httpStatus } : {}) };
      } else if (last.status === "unknown" || last.status === "sent_after_stop") {
        lastIncompletion = { kind: "outcome_unknown", callId: last.callId, ...(last.resolution ? { resolution: last.resolution.exit } : {}) };
      } else if (last.status === "received" && last.receipt && TRUNCATED_FINISH_REASONS.has(last.receipt.finishReason.trim().toLowerCase())) {
        lastIncompletion = { kind: "cut_off", callId: last.callId, finishReason: last.receipt.finishReason };
      }
    }
    let shrinkReason: string | null = null;
    if (shape !== "full") {
      const rejected = [...calls].reverse().find(meta => meta.confirmedFailure?.kind === "context_rejected");
      // M12a review fix batch 3 (finding 10): only a call that reached the provider was refused. A call set aside without being sent
      // (kind withheld: exit adjust_budget, decision D15, or a user pause before the send) or refused locally (notSent) never left the
      // engine, so it is never named as the call the provider refused.
      const refused = [...calls].reverse().find(meta => meta.confirmedFailure && meta.confirmedFailure.kind !== "withheld" && !meta.notSent);
      shrinkReason = rejected ? `the request of call ${rejected.callId} was rejected for its length${rejected.notSent ? " by the transport guard" : ""}`
        : refused ? `the user chose to retry with materials reduced after call ${refused.callId} was refused${refused.confirmedFailure?.httpStatus ? ` (HTTP ${refused.confirmedFailure.httpStatus})` : ""}`
          : `the request shape is ${shape}`;
    }
    return { lastIncompletion, shrinkReason };
  }

  /**
   * The next shape of the shrink ladder after a length rejection or the transport guard (charter 5):
   * the first shape of the definition's ladder after the current one that would actually provide some
   * material of the rejected request differently. A shape that changes nothing is skipped, never sent
   * again as the same request: level two by path without a tool that reads task files; nothing at level
   * three or in older revision entries to shrink (an early stage); steps the declared-limit walk of the
   * rejected request already took. null: the ladder is used up, and the rejection pauses (charter 7.1).
   */
  private async nextShrinkShape(state: RunState, meta: CallMeta): Promise<RequestShape | null> {
    const ladder = this.runtime.shrinkLadder;
    const level = ladder.indexOf(state.requestShape);
    if (level < 0) return null;
    const inventory = await this.store.readOptionalJson<InputInventory>(callPaths(meta.callId).inputs).catch(() => null);
    const walk = inventory?.limitWalk;
    if (walk?.stillOver) return null; // the walk already applied every step of the ladder
    for (const shape of ladder.slice(level + 1))
      if (await this.shapeChangesRequest(state, meta, shape)) return shape;
    // At paths, the bounded completed reads are the last releasable payload. Only an actual
    // rejected inventory with a verified net reduction can take this same-shape step once.
    if (state.requestShape === "paths" && (canReadFiles(toolNames(meta.offeredTools)) || meta.wrapUp != null) && inventory) {
      const history = await this.stageHistory(meta.stageId, "paths");
      if (await readRetentionReleaseWouldShrink(this.store, inventory.entries,
        history.shrinkReason ?? "the request shape of this stage", history.lastIncompletion, canReadFiles(toolNames(meta.offeredTools)))) return "paths";
    }
    return null;
  }

  /**
   * Whether the rejected request, sent at another shape, would provide any material differently (the
   * steps its declared-limit walk took count as taken). When the materials cannot be gathered here, the
   * shape is tried: the new request then meets the same condition and reports it as usual.
   */
  private async shapeChangesRequest(state: RunState, meta: CallMeta, to: RequestShape): Promise<boolean> {
    try {
      const inventory = await this.store.readOptionalJson<InputInventory>(callPaths(meta.callId).inputs).catch(() => null);
      // Only an output actually carried complete can be a new step. Ordinary no-reader stages
      // keep their previous policy; a finishing call may release its bounded retained evidence.
      const toolOutputs = (inventory?.entries ?? []).filter(entry => entry.role === "tool_output" && entry.delivery === "provided").length;
      const history = await this.stageHistory(meta.stageId, to);
      return await shapeWouldChangeRequest(this.store, state, { from: state.requestShape, to, readTool: canReadFiles(toolNames(meta.offeredTools)),
        extra: new Set(inventory?.limitWalk?.steps ?? []), toolOutputs, inputEntries: inventory?.entries, releaseReadRetention: true,
        finishingCapacity: meta.wrapUp != null,
        shrinkReason: history.shrinkReason ?? "the request shape of this stage", lastIncompletion: history.lastIncompletion,
        toolRounds: stageRounds(await readRounds(this.store), meta.stageId).map(round => round.callId),
        ...(this.options.materials ? { materialOverrides: this.options.materials } : {}), heldRuns: await this.heldRuns() });
    } catch {
      // A finishing call without a reader needs the verified net-progress proof. An
      // unreadable candidate must not authorize its new full-to-paths resend.
      return meta.wrapUp == null || canReadFiles(toolNames(meta.offeredTools));
    }
  }

  /**
   * The stop boundary (charter 9.3) holds when the last delivered stage is the boundary and the next
   * stage has not sent anything yet. It is checked by the single advance path, so single steps, Auto,
   * resume, restart and drivers all stop there until the user changes the boundary.
   */
  private async boundaryHolds(state: RunState): Promise<boolean> {
    const control = await readControl(this.store, this.now());
    if (control.stopAfterStageId === null || state.position.delivered.at(-1) !== control.stopAfterStageId || !state.position.stageId) return false;
    const calls = await this.calls.stageCalls(state.position.stageId);
    return calls.every(meta => meta.status === "prepared" || meta.status === "no_response_confirmed");
  }

  private async enterStopBoundary(state: RunState): Promise<RunState> {
    if (state.machine.kind === "waiting_user" && state.machine.reason === "stop_boundary") return state;
    const next = await this.setMachine(state, { kind: "waiting_user", reason: "stop_boundary" });
    await this.log.activityBestEffort({ kind: "stop_boundary", stageId: state.position.stageId,
      detail: `The run waits at the stop boundary after ${state.position.delivered.at(-1)}; it continues when the user changes the boundary.` });
    return next;
  }

  /**
   * A failure the provider confirmed: a request not delivered is retried after the configured waits
   * (a new call each time; never a round); a length rejection moves to the next shrink level; after
   * that, or for a model that cannot be used, the run pauses with the cause of the failure.
   */
  private async afterConfirmedFailure(state: RunState, meta: CallMeta, failure: ProviderFailure, options: StepOptions, endedAt?: string): Promise<EngineView> {
    const stageId = state.position.stageId!;
    if (failure.kind === "author_no_answer") {
      const proof = failure.options.authorNoAnswer;
      if (!await this.authorNoAnswerBound(meta, proof) || state.openCall?.callId !== meta.callId || state.position.stageId !== meta.stageId) {
        const saved = await this.calls.readMeta(meta.callId);
        if (saved?.receipt || await this.calls.hasAnswer(meta.callId))
          return this.technicalPauseNow("call_outcome_unknown", "The no-answer notification conflicts with an existing answer or receipt; both original records are preserved and no replacement is sent.");
        meta = await this.calls.setStatus(saved ?? meta, "unknown", { outcomeDetail: "The claimed cooperative no-answer failure could not be bound to this request; no automatic resend is authorized.", ...(endedAt ? { endedAt } : {}) });
        await this.finishAuthorRetry(meta, "unknown");
        return this.technicalPauseNow("call_outcome_unknown", meta.outcomeDetail!);
      }
      meta = await this.calls.setStatus(meta, "no_response_confirmed", { confirmedFailure: { kind: "author_no_answer", authorNoAnswer: proof!, ...(failure.httpStatus !== undefined ? { httpStatus: failure.httpStatus } : {}) },
        outcomeDetail: "The bound cooperative text worker ended with no accepted answer. Upstream processing and token/cost usage may have occurred and remain unknown.", ...(endedAt ? { endedAt } : {}) });
      await this.finishAuthorRetry(meta, "failed_no_answer");
      return this.retryAuthorNoAnswer(state, meta, proof!, options);
    }
    // A request refused locally (transport guard, model configuration) never left this engine: the
    // sent mark written ahead of the hand-over is kept in the history, and notSent says so. A request that
    // left records when this process saw the provider's answer (M12a part B, decision D10).
    meta = await this.calls.setStatus(meta, "no_response_confirmed", { outcomeDetail: failure.message,
      confirmedFailure: { kind: failure.kind, ...(failure.httpStatus !== undefined ? { httpStatus: failure.httpStatus } : {}) },
      ...(failure.options.localRefusal ? { notSent: true as const, sentWith: undefined } : endedAt ? { endedAt } : {}) });
    if (meta.transportRecovery) {
      await this.finishAuthorRetry(meta, "failed_no_answer");
      return this.technicalPauseNow("provider_unavailable", `${failure.message} A bounded cooperative-author recovery ended with another failure class; no separate legacy retry chain is started.`, { httpStatus: failure.httpStatus });
    }
    if (failure.kind === "not_sent") {
      const attempt = meta.plan?.resendOf?.reason === "technical_retry" ? meta.plan.resendOf.attempt : 0;
      const delays = this.runtime.technicalRetryDelaysMs;
      if (attempt < delays.length) {
        await this.log.activityBestEffort({ kind: "technical_retry", stageId, detail: `Call ${meta.callId} was not delivered (${failure.message}); technical retry ${attempt + 1} of ${delays.length} after ${delays[attempt]} ms (not a round).` });
        const requested = await this.waitUnlessControlled(delays[attempt]);
        if (requested) return this.describe(await this.applyUserControl(state, requested));
        return this.resend(state, meta, { reason: "technical_retry", attempt: attempt + 1 }, options);
      }
      return this.technicalPauseNow("provider_unavailable", `${this.reviewerPrefix(meta)}${failure.message} The request was not delivered after ${delays.length} technical ${delays.length === 1 ? "retry" : "retries"}.`, { httpStatus: failure.httpStatus });
    }
    if (failure.kind === "context_rejected") {
      // The shrink ladder (charter 5; materials.ts): the next shape of the definition's ladder that changes
      // the request; each resend is a new call, never a round. When none is left, context_rejected.
      const ladder = this.runtime.shrinkLadder;
      const shape = await this.nextShrinkShape(state, meta);
      if (shape) {
        await this.log.activityBestEffort({ kind: "shrink_resend", stageId, detail: `Call ${meta.callId} was rejected for its length (${failure.message}); the request is sent again with request shape ${shape}${shape === state.requestShape ? "; bounded read results are released to their saved paths after a verified reduction" : ""} (not a round).` });
        const shrunk: RunState = { ...state, requestShape: shape, updatedAt: this.now() };
        await this.store.writeState(shrunk);
        return this.resend(shrunk, meta, { reason: "shrink", attempt: ladder.indexOf(shape) }, options);
      }
      // Materials as paths are offered only when the rejected request offered a tool that reads task
      // files and the paths shape would change it (level two not already by path, and there is some).
      const pathsHelps = canReadFiles(toolNames(meta.offeredTools)) && !shapeAtLeast(state.requestShape, "paths") && await this.shapeChangesRequest(state, meta, "paths");
      return this.technicalPauseNow("context_rejected", `${failure.message} The request was rejected for its length after the shrink ladder (${ladder.join(" -> ")}; this request had shape ${state.requestShape}).`,
        { httpStatus: failure.httpStatus, requestOffersTools: pathsHelps });
    }
    return this.technicalPauseNow("provider_unavailable", `${this.reviewerPrefix(meta)}${failure.message}`, { httpStatus: failure.httpStatus });
  }

  /** Only a terminal, pure-text, no-publication proof can authorize this narrower recovery. */
  private async authorNoAnswerBound(meta: CallMeta, proof: AuthorNoAnswerEvidence | undefined): Promise<boolean> {
    const saved = await this.calls.readMeta(meta.callId);
    if (!saved || saved.status !== meta.status || saved.channel !== meta.channel || saved.stageId !== meta.stageId || saved.model.id !== meta.model.id
      || saved.notSent || saved.receipt || !isAuthorNoAnswerEvidence(proof) || meta.channel !== "api" || meta.notSent || meta.receipt
      || proof.taskId !== path.basename(this.root) || proof.callId !== meta.callId || proof.stageId !== meta.stageId || proof.modelId !== meta.model.id
      || (await this.readIdentity()).kind !== "match" || await this.calls.hasAnswer(meta.callId) || await this.store.exists(callPaths(meta.callId).partial)) return false;
    if (meta.status !== "sent" && !(meta.status === "no_response_confirmed" && meta.confirmedFailure?.kind === "author_no_answer"
      && JSON.stringify(meta.confirmedFailure.authorNoAnswer) === JSON.stringify(proof))) return false;
    return rescueSha256(await this.store.readBytes(callPaths(meta.callId).request)) === proof.requestSha256;
  }

  private authorFailureBinding(meta: CallMeta, proof: AuthorNoAnswerEvidence): string {
    return rescueSha256(JSON.stringify([meta.callId, meta.stageId, meta.model.id, proof.schemaVersion, proof.code, proof.taskId,
      proof.requestSha256, proof.failureSha256, proof.claimSha256, proof.workerId]));
  }

  /** Close the actual observed recovery span before ordinary answer/tool handling can start more work. */
  private async finishAuthorRetry(meta: CallMeta, outcome: "repaired" | "failed_no_answer" | "unknown" | "not_sent"): Promise<void> {
    if (!meta.transportRecovery) return;
    let attempt = (await readRescueAttempts(this.store, meta.stageId)).find((item): item is AuthorRetryRescueAttempt => item.schemaVersion === 3 && item.callId === meta.callId);
    if (!attempt || attempt.endedAt) return;
    if (!rescueCallMatches(attempt, meta)) throw new StorageIoError("read", rescueAttemptPaths(attempt.stageId, attempt.attempt).record, new Error("The transport recovery call binding changed."));
    const at = outcome === "not_sent" && finalReportInputRefusal(meta) ? meta.endedAt ?? this.now() : this.now();
    if (outcome === "repaired") attempt = await updateRescueAttempt(this.store, attempt, { outcome: "received", at, detail: "The ordinary scientific replacement has a saved answer; no auxiliary text enters the scientific chain." });
    await updateRescueAttempt(this.store, attempt, { outcome, at, endedAt: at, detail: outcome === "repaired"
      ? "The ordinary scientific transport recovered; scientific validity remains separate."
      : outcome === "unknown" ? "The replacement's outcome is unknown; it is not resent automatically."
        : outcome === "not_sent" ? "The reserved replacement was withheld locally before transport."
          : "The scientific replacement ended without a deliverable answer; processing and usage are not assumed zero." });
    if (taskRuntime(this.root).technicalRescueCallId === meta.callId) taskRuntime(this.root).technicalRescueCallId = null;
  }

  /** Reuse the ordinary scientific call path, sharing the three-attempt journal with derived-record repair. */
  private async retryAuthorNoAnswer(state: RunState, failed: CallMeta, proof: AuthorNoAnswerEvidence, options: StepOptions): Promise<EngineView> {
    const pause = (detail: string) => this.technicalPauseNow("provider_unavailable", detail);
    const policy = await readRescuePolicy(this.store);
    if (policy?.schemaVersion !== 3 || options.tolerant || failed.technicalRescue)
      return pause("A cooperative author ended without an accepted answer. This task's saved policy does not authorize automatic scientific transport recovery.");
    const requested = await checkpoint(this.store, this.now(), "before_send");
    if (requested) return this.describe(await this.applyUserControl(state, requested));
    const budget = (await this.budgetNow(failed.stageId)).status;
    if (reachedItems(budget).length) return this.technicalPauseNow("hard_budget", hardBudgetDetail(budget));
    const previous = await readRescueAttempts(this.store, failed.stageId), delayMs = this.runtime.technicalRetryDelaysMs[previous.length];
    if (previous.length >= 3 || delayMs === undefined) return pause("The stage's shared technical recovery allowance or configured retry waits are exhausted; the original failure remains preserved.");
    const selected = await this.selection(failed.stageId);
    if (selected.channel !== "api" || !selected.provider || selected.modelId !== failed.model.id)
      return pause("The original author model is unavailable or changed; automatic recovery does not switch models.");
    if (!await this.authorNoAnswerBound(failed, proof)) return this.technicalPauseNow("call_outcome_unknown", "The original no-answer proof changed; no replacement is sent.");
    const replacementId = newCallId(), startedAt = this.now(), sourceBinding = this.authorFailureBinding(failed, proof);
    let attempt = await beginAuthorRetryRescue(this.store, { stageId: failed.stageId, blockedCallId: failed.callId, callId: replacementId,
      requestSha256: proof.requestSha256, failureEvidence: proof, sourceBinding, at: startedAt,
      detail: `A terminal cooperative text worker returned no accepted answer; wait ${delayMs} ms before the counted ordinary scientific replacement. Upstream work/usage is unknown.` });
    if (!attempt) return pause("The stage's three shared technical recovery attempts are exhausted.");
    const runtime = taskRuntime(this.root); runtime.technicalRescueCallId = replacementId;
    try {
      await this.log.activityBestEffort({ kind: "technical_retry", stageId: failed.stageId, detail: `Task-local transport rescue ${attempt.attempt} of 3 reserves ordinary scientific call ${replacementId} after ${failed.callId}; waiting ${delayMs} ms. No unprocessed/zero-cost claim is made.` });
      const controlled = await this.waitUnlessControlled(delayMs);
      if (controlled) {
        attempt = await updateRescueAttempt(this.store, attempt, { outcome: "not_sent", endedAt: this.now(), at: this.now(), detail: "User control ended the recovery wait before any replacement was sent." });
        return this.describe(await this.applyUserControl(state, controlled));
      }
      const current = await this.store.readState(), original = await this.calls.readMeta(failed.callId), selectedNow = await this.selection(failed.stageId);
      if (current.openCall?.callId !== failed.callId || current.position.stageId !== failed.stageId || !original
        || (await readRescuePolicy(this.store))?.schemaVersion !== 3 || selectedNow.channel !== "api" || !selectedNow.provider || selectedNow.modelId !== failed.model.id
        || !await this.authorNoAnswerBound(original, proof) || this.authorFailureBinding(original, proof) !== sourceBinding) {
        attempt = await updateRescueAttempt(this.store, attempt, { outcome: "not_sent", endedAt: this.now(), at: this.now(), detail: "Original failure bindings changed during the wait; no replacement was sent." });
        return this.technicalPauseNow("call_outcome_unknown", "The original failure binding changed during transport recovery.");
      }
      await this.openNextCall(current, { ...freshPlan(failed.plan), resendOf: { callId: failed.callId, reason: "technical_retry", attempt: attempt.attempt } }, replacementId);
      return await this.stageStep(options);
    } finally {
      const actual = (await readRescueAttempts(this.store, failed.stageId)).find((item): item is AuthorRetryRescueAttempt => item.schemaVersion === 3 && item.callId === replacementId);
      if (actual && !actual.endedAt) {
        const meta = await this.calls.readMeta(replacementId);
        if (!meta || meta.status === "prepared") {
          const at = this.now();
          await updateRescueAttempt(this.store, actual, { outcome: "not_sent", at, endedAt: at, detail: "The reserved ordinary replacement was not handed to transport before the step returned." });
        }
      }
      if (runtime.technicalRescueCallId === replacementId) runtime.technicalRescueCallId = null;
    }
  }

  /** M11a (charter 7.1, 8.1): a pause for the reviewer model says so; the call is never sent to the author model instead. */
  private reviewerPrefix(meta: CallMeta): string {
    if (meta.modelRole !== "reviewer") return "";
    return `The reviewer model ${meta.model.id} chosen for the review stages in the run configuration cannot be used now; the call was not sent to the author model instead. `
      + "Retry, choose another reviewer model (or none, for the author model) in the run configuration, or give a model with the exit. ";
  }

  private async resend(state: RunState, meta: CallMeta, resend: { reason: "technical_retry" | "shrink"; attempt: number }, options: StepOptions): Promise<EngineView> {
    await this.openNextCall(state, { ...freshPlan(meta.plan), ...(resend.reason === "shrink" ? { releaseReadRetention: true as const } : {}),
      resendOf: { callId: meta.callId, ...resend } });
    return this.stageStep(options);
  }

  /** Waits before a technical retry; a pause or stop ends the wait at once. */
  private async waitUnlessControlled(ms: number): Promise<UserControlRequest | null> {
    const runtime = taskRuntime(this.root);
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (runtime.requested) return runtime.requested;
      await delay(Math.min(50, Math.max(0, end - Date.now())));
    }
    return checkpoint(this.store, this.now(), "before_send");
  }

  // ---------------------------------------------------------------- tool rounds

  /** Records a tool-round answer: its checked entries and the text outside its blocks (written once), then continues the round. */
  private async startToolRound(state: RunState, meta: CallMeta, chain: CallMeta[], answer: ToolRoundAnswer, offered: ToolName[], options: StepOptions): Promise<EngineView> {
    const paths = toolRoundPaths(meta.callId);
    await this.store.writeText(paths.outside, answer.outsideText);
    // A block that held text not read as a request goes back verbatim with the next request (it is never executed).
    const record = derivedToolRound(meta, chain.map(item => item.callId), answer, offered, this.toolLimits, this.now());
    await this.store.writeJson(paths.round, record);
    return this.continueToolRound(state, meta, record, options);
  }

  /**
   * Counts the round once (rejections, adjustments and local defects are recorded with it), then runs
   * the executable entries in order: before each one the between-tools checkpoint applies a pause or
   * stop; each operation is prepared, running, then result_saved. An operation found running (the
   * engine stopped meanwhile) is saved as interrupted and never run again automatically.
   */
  private async continueToolRound(state: RunState, meta: CallMeta, record: ToolRoundRecord, options: StepOptions): Promise<EngineView> {
    const stageId = state.position.stageId!;
    if (!roundOf(await readRounds(this.store), stageId, meta.callId)) state = await this.registerToolRound(state, meta, record);
    state = await this.setMachine(state, { kind: "executing", activity: "tools" });
    for (const entry of record.entries) {
      if (!entry.executable || !entry.tool) continue;
      const opId = `${meta.callId}-op-${String(entry.position).padStart(2, "0")}`;
      let op: ToolOpRecord | null;
      try { op = await readToolOp(this.store, meta.callId, entry.position); }
      catch (error) {
        if (!options.tolerant || !(error instanceof StorageIoError)) throw error;
        // After continue_with_limitation: the record is kept aside; whether the operation ran is not known, so it is not run again.
        const relative = toolRoundPaths(meta.callId).op(entry.position);
        const kept = await this.store.moveAside(relative, this.now());
        const summary = `The record of this operation could not be read (${error.message}); it was kept as ${kept}. Whether the operation ran is not known; it is not run again automatically. Request it again if it is still needed.`;
        await writeToolOp(this.store, { schemaVersion: 1, opId, callId: meta.callId, stageId, position: entry.position, tool: entry.tool, params: entry.params, status: "prepared", history: [] },
          "result_saved", this.now(), interrupted(summary));
        state = await this.addNotes(state, [{ kind: "limitation", at: this.now(), text: `Operation ${opId}: ${summary}` }]);
        continue;
      }
      if (op?.status === "result_saved") { this.unsavedToolResults.delete(opId); continue; }
      if (op?.status === "running") {
        // A result produced in this process whose record could not be written is written now; it is never run again.
        const held = this.unsavedToolResults.get(op.opId);
        if (held) {
          await this.saveToolResult(op, held.result, held.endedAt);
          this.unsavedToolResults.delete(op.opId);
          await this.log.activityBestEffort({ kind: "tool_operation", stageId, detail: `Operation ${op.opId} (${op.tool}) had completed, but saving its result had failed; the result held in memory was saved now.` });
          continue;
        }
        // M11a: the executor reconciles the operation with its own records first (a program run that had ended is registered as usual).
        const reconciled = await this.reconcileOperation(op);
        if (reconciled) {
          try { await this.saveToolResult(op, reconciled); }
          catch (error) {
            if (error instanceof StorageIoError) this.unsavedToolResults.set(op.opId, { result: reconciled });
            throw error;
          }
          await this.log.activityBestEffort({ kind: "tool_operation", stageId, detail: `Operation ${op.opId} (${op.tool}) had no saved result after the engine stopped; it was reconciled with the executor's records (${reconciled.outcome}).` });
          continue;
        }
        await writeToolOp(this.store, op, "result_saved", this.now(), interrupted("The operation was running when the engine stopped (a restart or a crash), so no result of it was kept; it is not run again automatically. Request it again if it is still needed."));
        await this.log.activityBestEffort({ kind: "tool_operation", stageId, detail: `Operation ${op.opId} (${op.tool}) had no result after the engine stopped; it is returned as interrupted.` });
        continue;
      }
      const requested = await checkpoint(this.store, this.now(), "between_tools");
      if (requested) return this.describe(await this.applyUserControl(state, requested));
      op ??= { schemaVersion: 1, opId, callId: meta.callId, stageId, position: entry.position, tool: entry.tool, params: entry.params, status: "prepared", history: [] };
      if (!op.history.length) op = await writeToolOp(this.store, op, "prepared", this.now());
      op = await writeToolOp(this.store, op, "running", this.now());
      const result = await this.executeTool(op);
      const endedAt = this.now();
      try { await this.saveToolResult(op, result, endedAt); }
      catch (error) {
        // The result is held until it can be written (the step is repeated after the storage pause).
        if (error instanceof StorageIoError) this.unsavedToolResults.set(op.opId, { result, endedAt });
        throw error;
      }
    }
    await this.openNextCall(state, { purpose: "stage", afterToolRound: meta.callId });
    return this.stageStep(options);
  }

  /** Once per tool-round answer: rejection events, local defects, notes for the delivery record, then the round count. */
  private async registerToolRound(state: RunState, meta: CallMeta, record: ToolRoundRecord): Promise<RunState> {
    const stageId = state.position.stageId!;
    const now = this.now();
    const notes: LocalNote[] = record.notes.map(note => ({ kind: note.kind, text: `Call ${meta.callId}: ${note.text}`, at: now }));
    const logged = await this.loggedToolEvents(meta.callId);
    let defect: { checkId: string; detail: string } | null = null;
    for (const entry of record.entries) {
      for (const problem of entry.problems) {
        const location = `call ${meta.callId}, ${problem.location}`;
        if (!logged.has(`rejection|${location}`)) await rejectOperation(this.log, problem.checkId, "model", { stageId, location, value: problem.value, acceptable: problem.acceptable });
        notes.push({ kind: "tool_request_rejected", checkId: problem.checkId, at: now, text: `Call ${meta.callId}, ${problem.location}: received ${problem.value}; not executed. Accepted: ${problem.acceptable}.` });
      }
      for (const adjustment of entry.adjustments)
        notes.push(rewriteContent(adjustment.checkId, `Call ${meta.callId}, ${adjustment.location}: received ${adjustment.value}; ${adjustment.detail}.`, now));
      for (const item of entry.defects) {
        const detail = `call ${meta.callId}, ${item.location}: ${item.detail}`;
        if (!logged.has(`local_defect|${detail}`)) notes.push(await localDefect(this.log, "tool-rule-unsatisfiable", stageId, detail, now));
        else notes.push({ kind: "local_defect", checkId: item.checkId, text: detail, at: now });
        defect ??= { checkId: item.checkId, detail };
      }
    }
    for (const [index, form] of record.blockForms.entries()) {
      const withText = record.blocksWithText?.some(block => block.block === index + 1) ?? false;
      if (form === "json" && !withText) continue;
      const how = [form.endsWith("+repaired") ? "typographic quotes or trailing commas outside string values were read as JSON" : "",
        form.startsWith("json_lines") ? "several JSON values were read one after another" : "",
        withText ? "text in the block that is not a request was not executed and is returned verbatim with the next request" : "",
        form.startsWith("unreadable") || (form.startsWith("json_with_text") && !withText) ? "JSON-like text that could not be read is reported as an entry that cannot be executed" : ""].filter(Boolean);
      notes.push(rewriteContent("tool-block-lenient-reading", `Call ${meta.callId}: tool request block ${index + 1} was read leniently (${form}): ${how.join("; ") || "read as written"}. The block is kept verbatim in the raw answer.`, now));
    }
    // A round with a local defect is refunded, never counted (charter 7.1). Every stage stays bounded
    // (charter 6): once as many rounds as the cap are refunded, the next request offers no tools (requestContext).
    const next = await this.addNotes(state, notes);
    const executable = record.entries.filter(entry => entry.executable).length;
    await recordRound(this.store, stageId, { callId: meta.callId, at: now, entries: record.entries.length, executable, rejected: record.entries.length - executable, refunded: defect });
    await this.log.activityBestEffort({ kind: "tool_round", stageId, detail: `Call ${meta.callId} is a tool round: ${record.entries.length} entries, ${executable} executable, ${record.entries.length - executable} rejected${defect ? "; a local rule could not be satisfied, so the round is not counted" : ""}.` });
    return next;
  }

  /** Rejection and local-defect events already written for a tool round (a repeated registration after a crash writes none twice). */
  private async loggedToolEvents(callId: string): Promise<Set<string>> {
    const { records } = await readRunRecords<RunEvent>(this.store, EVENTS_PATH);
    const keys = new Set<string>();
    for (const event of records) {
      if (event.kind === "rejection" && event.origin === "model" && event.detail.includes(callId)) keys.add(`rejection|${event.detail.slice(0, event.detail.indexOf(": "))}`);
      if (event.kind === "local_defect" && event.detail.includes(callId)) keys.add(`local_defect|${event.detail}`);
    }
    return keys;
  }

  /**
   * Saves an operation's result (M7): its output text as a file of its own beside the record
   * (calls/<callId>/ops/NN.output.txt, written first), so that a later request can give the output by path
   * on the shrink ladder and the model can read it with read_file; the record keeps its path, size and
   * sha256 instead of the text. endedAt (M12a part B, decision D10): when this process saw the operation return the result; none for
   * a result reconciled after a restart.
   */
  private async saveToolResult(op: ToolOpRecord, result: ToolResult, endedAt?: string): Promise<void> {
    let saved = result;
    if (result.output !== undefined) {
      const outputPath = toolOutputPath(op.callId, op.position);
      const bytes = Buffer.from(result.output, "utf8");
      await this.store.writeText(outputPath, bytes);
      const { output: _output, ...rest } = result;
      void _output;
      saved = { ...rest, outputPath, outputBytes: bytes.length, outputSha256: createHash("sha256").update(bytes).digest("hex") };
    }
    await writeToolOp(this.store, endedAt ? { ...op, endedAt } : op, "result_saved", this.now(), saved);
  }

  /**
   * Runs one operation. A stop aborts it; one that does not end within the stop grace period is recorded as interrupted.
   * M11a: a program run (python) is aborted by a pause as well as by a stop: the executor ends its process tree and returns
   * it as user cancelled, and the engine waits for that longer than the executor's bounded end (programStopGraceMs: the tree
   * termination, the wait for the end and a margin to record it; charter 9.3). A program run not returned even then is saved
   * as interrupted without claiming its files unused: the executor still records how it ended and registers what it produced.
   */
  private async executeTool(op: ToolOpRecord): Promise<ToolResult> {
    const runtime = taskRuntime(this.root);
    const controller = new AbortController();
    const program = op.tool === "python";
    let signalStop!: (request: UserControlRequest) => void;
    const stopped = new Promise<UserControlRequest>(resolve => { signalStop = resolve; });
    const onStop = () => signalStop("stop");
    const onPause = () => signalStop("pause");
    runtime.inFlight = controller;
    runtime.stopListeners.add(onStop);
    if (program) runtime.pauseListeners.add(onPause);
    const running: Promise<SettledValue<unknown>> = (async () => this.options.tools!.execute({
      opId: op.opId, callId: op.callId, stageId: op.stageId, position: op.position, tool: op.tool, params: op.params, taskRoot: this.root, signal: controller.signal, requestedBy: "model",
    }))().then(value => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
    try {
      if (runtime.requested === "stop") onStop();
      else if (program && runtime.requested === "pause") onPause();
      const first = await Promise.race([running, stopped]);
      if (first === "stop" || first === "pause") {
        const verb = first === "pause" ? "paused" : "stopped";
        controller.abort(userControlAbort(first));
        const graceMs = program ? programStopGraceMs(this.stopGraceMs) : this.stopGraceMs;
        const settled = await this.settleWithin(running, graceMs);
        if (!settled && program) {
          return interrupted(`The user ${verb} the run while this program run was running and it was not returned within ${Math.round(graceMs / 1000)} s, the time allowed for ending a program run; `
            + `its outcome is not known here. Its execution record (${executionPaths(op.opId).record}) says how it ended once that is recorded, and a file it produced is registered as program output of that run.`);
        }
        if (!settled) return interrupted(`The user ${verb} the run while this operation was running and it did not end within the stop grace period; its outcome is not known and nothing it may still produce is used.`);
        return settled.ok ? checkedResult(settled.value) : interrupted(`The user ${verb} the run while this operation was running; it was interrupted (${describeError(settled.error)}).`);
      }
      if (first.ok) return checkedResult(first.value);
      if (controller.signal.aborted) return interrupted(`The operation was interrupted (${describeError(first.error)}).`);
      return { outcome: "failed", summary: `The tool raised an error: ${describeError(first.error)}` };
    } finally {
      runtime.inFlight = null;
      runtime.stopListeners.delete(onStop);
      runtime.pauseListeners.delete(onPause);
    }
  }

  /**
   * M11a: an operation found running after a restart is first reconciled by its executor (program execution checks its
   * execution record, the process and its output on disk). null: the executor keeps no such record, or reconciling failed
   * (the operation is then recorded as interrupted as before). Nothing is run again.
   */
  private async reconcileOperation(op: ToolOpRecord): Promise<ToolResult | null> {
    const tools = this.options.tools;
    if (!tools?.reconcile) return null;
    try {
      const result = await tools.reconcile({ opId: op.opId, callId: op.callId, stageId: op.stageId, position: op.position, tool: op.tool, params: op.params,
        taskRoot: this.root, signal: new AbortController().signal, requestedBy: "model" });
      return result === null ? null : checkedResult(result);
    } catch (error) {
      if (error instanceof StorageIoError) throw error;
      await this.log.activityBestEffort({ kind: "tool_operation", stageId: op.stageId, detail: `Operation ${op.opId} (${op.tool}) could not be reconciled with the executor's records (${describeError(error)}); it is returned as interrupted.` });
      return null;
    }
  }

  // ---------------------------------------------------------------- delivery

  /**
   * Applies a saved delivery (commit order in commit.ts); a run that now waits at the stop boundary
   * says so in the activity record. After continue_with_limitation (tolerant), an earlier delivery
   * record that cannot be read is left out of run/registry.json with a note for the next delivery.
   */
  private async commit(state: RunState, record: DeliveryRecord, options: StepOptions = {}): Promise<RunState> {
    const tolerantNotes: LocalNote[] | undefined = options.tolerant ? [] : undefined;
    const committed = await applyDelivery(this.store, state, record, this.now(), { log: this.log, control: await readControl(this.store, this.now()), tolerantNotes });
    for (const note of tolerantNotes ?? []) await this.log.activityBestEffort({ kind: "limitation", stageId: record.stageId, detail: note.text });
    if (committed.machine.kind === "waiting_user" && committed.machine.reason === "stop_boundary")
      await this.log.activityBestEffort({ kind: "stop_boundary", stageId: committed.position.stageId,
        detail: `${record.stageId} is delivered and is the stop boundary; the run waits until the user changes the boundary.` });
    return committed;
  }

  /**
   * Writes and applies the delivery of the current stage. An answer registered as an incomplete
   * delivery is delivered whatever it contains (a tool request block in it is not executed).
   */
  private async deliver(state: RunState, meta: CallMeta, incomplete: boolean, options: StepOptions = {}, prepared?: PreparedAnswer): Promise<EngineView> {
    const stageId = state.position.stageId!;
    let answer = prepared;
    if (!answer) {
      try { await this.store.readText(callPaths(meta.callId).answer); }
      catch (error) {
        if (!options.tolerant || !(error instanceof StorageIoError)) throw error;
        await this.setAsideOpenCall(state, `its saved answer could not be read (${error.message})`);
        return this.stageStep(options);
      }
      const chain = await this.chainOf(meta);
      const text = await this.spliceText(chain);
      const root = chain[0];
      answer = { chain, text, interpretation: interpretAnswer(text, { toolsOffered: toolNames(root.offeredTools).length > 0, wrapUp: Boolean(root.wrapUp),
        manuscriptStage: isManuscriptStage(stageId), forceDelivery: true }) };
    }
    if (answer.interpretation.kind !== "delivery") throw new Error("A tool round cannot be delivered.");
    await this.options.hooks?.beforeCommit?.(stageId);
    state = await this.setMachine(state, { kind: "executing", activity: "committing" });
    let notes: LocalNote[] = [...state.pendingNotes];
    const finishReason = meta.receipt?.finishReason ?? "unrecorded";
    const reason = finishReason.trim().toLowerCase();
    if (!incomplete && !COMPLETE_FINISH_REASONS.has(reason)) notes = mergeNotes(notes, [{ kind: "unrecognized_finish_reason", at: this.now(),
      text: `Call ${meta.callId} reported finish reason "${finishReason}", which this engine does not recognize; the answer was delivered as received and was not treated as truncated.` }]);
    for (const segment of answer.chain) if (segment.receipt?.transportNote) notes = mergeNotes(notes, [{ kind: "transport", at: this.now(), text: `Call ${segment.callId}: ${segment.receipt.transportNote}` }]);
    if (incomplete) notes.push({ kind: "incomplete_delivery", at: this.now(),
      text: `Registered as an incomplete delivery by the user after the answer ending with call ${meta.callId} remained truncated or empty (finish reason "${finishReason}"); every segment is kept.` });
    const stageCalls = await this.calls.stageCalls(stageId);
    const record = await writeDelivery(this.store, {
      state, segments: answer.chain, stageCalls, toolRoundCallIds: stageRounds(await readRounds(this.store), stageId).map(round => round.callId),
      text: answer.text, answer: answer.interpretation, stamp: buildStamp(this.build), incomplete, notes, now: this.now(), tolerant: options.tolerant,
      ...(isReviewStage(stageId) ? { reviewMode: await this.reviewMode(stageId, stageCalls) } : {}),
    });
    return this.describe(await this.commit(state, record, options));
  }

  /** M11a (charter 8.1): the review mode of a review stage from its call records; a record that cannot be filled says why (never a pause). */
  private async reviewMode(stageId: StageId, stageCalls: CallMeta[]): Promise<Awaited<ReturnType<typeof reviewModeOf>> | { unavailable: string }> {
    try { return await reviewModeOf(this.store, stageId, stageCalls, await readReviewerModel(this.store)); }
    catch (error) { return { unavailable: `the review mode could not be filled from the call records (${describeError(error)})` }; }
  }

  private async setMachine(state: RunState, machine: MachineState): Promise<RunState> {
    if (JSON.stringify(state.machine) === JSON.stringify(machine)) return state;
    const next = { ...state, machine, updatedAt: this.now() };
    await this.store.writeState(next);
    return next;
  }

  private async applyUserControl(state: RunState, request: UserControlRequest): Promise<RunState> {
    const next = state.machine.kind === "technical_pause" || state.machine.kind === "flow_complete" ? state
      : await this.setMachine(state, { kind: "waiting_user", reason: request === "pause" ? "user_paused" : "user_stopped" });
    // The operation's answer is read from control.json next: the pause or stop was queued there before
    // the operation saw it (stop also turns Auto off), so the answer waits for that write to finish.
    await taskRuntime(this.root).controlWrites.catch(() => undefined);
    return next;
  }

  private async savedFiles(state: RunState): Promise<string[]> {
    const candidates: string[] = [];
    if (state.openCall) {
      const paths = callPaths(state.openCall.callId);
      candidates.push(paths.request, paths.inputs, paths.meta, paths.answer, paths.partial);
    }
    if (state.position.stageId) {
      const paths = deliveryPaths(state.position.stageId);
      candidates.push(paths.body, paths.researchNote, paths.delivery);
    }
    const saved: string[] = [];
    for (const file of candidates) if (await this.store.exists(file).catch(() => false)) saved.push(file);
    return saved;
  }

  private async recordPause(cause: TechnicalPauseCause, detail: string, stageId: StageId | null): Promise<void> {
    await this.log.eventBestEffort({ kind: "technical_pause", class: "technical_condition", cause, stageId, detail });
    await this.log.activityBestEffort({ kind: "technical_pause", stageId, detail: `${cause}: ${detail}` });
  }

  /** Records a technical pause from the state on disk; if it cannot be written, the pause is returned in memory. */
  private async technicalPauseNow(cause: TechnicalPauseCause, detail: string, options: { httpStatus?: number; requestOffersTools?: boolean } = {}): Promise<EngineView> {
    let state: RunState | null = null;
    try { state = await this.store.readState(); } catch { /* reported through the view below */ }
    const machine = technicalPause(cause, detail, state ? await this.savedFiles(state) : [], { httpStatus: options.httpStatus, toolsAvailable: options.requestOffersTools === true });
    if (state) {
      state = { ...state, machine, updatedAt: this.now() };
      try { await this.store.writeState(state); } catch { /* the disk keeps its last valid state */ }
    }
    await this.recordPause(cause, detail, state?.position.stageId ?? null);
    const view = await this.describe(state, machine);
    return view.machine.kind === "technical_pause" ? view : { ...view, machine };
  }

  // ---------------------------------------------------------------- user controls

  /** Immediate and persistent. An in-flight call is not interrupted; its answer is saved and not committed. */
  pause(): Promise<EngineView> { return this.userControl("pause"); }

  /** Immediate and persistent; also turns Auto off and tries to abort an in-flight call. */
  stop(): Promise<EngineView> { return this.userControl("stop"); }

  private async userControl(request: UserControlRequest): Promise<EngineView> {
    const foreign = await this.foreignFlowGate(request, "user");
    if (foreign) return foreign.view;
    const runtime = taskRuntime(this.root);
    runtime.resumePending = false;
    if (request === "stop") {
      runtime.requested = "stop";
      for (const listener of [...runtime.stopListeners]) listener();
      runtime.inFlight?.abort(userControlAbort("stop"));
    } else {
      if (runtime.requested !== "stop") runtime.requested = "pause";
      // M11a: a program run in flight ends at a pause too (its process tree is terminated); a call or any other tool goes on.
      for (const listener of [...runtime.pauseListeners]) listener();
    }
    // The in-memory flag already holds. If control.json cannot be written, the request is still
    // applied to the run state and the failure is reported to the caller.
    let persistFailure: unknown = null;
    try {
      await updateControl(this.store, () => this.now(), control => {
        if (request === "stop") { control.request = "stop"; control.auto = false; }
        else if (control.request !== "stop") control.request = "pause";
      });
    } catch (error) { persistFailure = error; }
    await this.log.eventBestEffort({ kind: "user_control", class: "user_action", control: request, stageId: await this.currentStageId(),
      detail: request === "stop" ? "User stopped the run; Auto is off." : "User paused the run." });
    await this.applyControlIfIdle().catch(() => undefined);
    if (persistFailure) throw persistFailure;
    return this.getState();
  }

  private async applyControlIfIdle(): Promise<void> {
    const release = tryLease(this.root, "internal");
    if (!release) return; // the running operation applies it at its next checkpoint
    try {
      const locked = await this.store.tryWithLock(async () => {
        if (!this.recovered) await this.recoverLocked();
        const requested = await checkpoint(this.store, this.now(), "before_send");
        if (requested) await this.applyUserControl(await this.store.readState(), requested);
      });
      if (locked.acquired) await this.recordLockNotes(locked.lockNotes);
    } finally { release(); }
  }

  /**
   * Clears a user pause or stop and continues; an unconfirmed stopped call is checked before any
   * resend. While an operation holds the task, it carries out the resume before releasing it.
   */
  async resume(origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("resume", origin);
    if (foreign) return foreign;
    const runtime = taskRuntime(this.root);
    runtime.requested = null;
    await updateControl(this.store, () => this.now(), control => { control.request = "none"; });
    await this.log.eventBestEffort({ kind: "user_control", class: "user_action", control: "resume", stageId: await this.currentStageId(), detail: "User resumed the run." });
    // A short internal step (recovery, applying a control, saving a late answer) is waited for.
    for (let waited = 0; runtime.leased && runtime.leaseHolder === "internal" && waited < RESUME_WAIT_MS; waited += 10) await delay(10);
    // From this check to taking the lease nothing awaits: a running operation carries out the resume itself.
    if (runtime.leased) { runtime.resumePending = true; runtime.resumeOrigin = origin; return { view: await this.getState() }; }
    return this.exclusive(origin, "resume", () => this.runStage());
  }

  /**
   * Auto on or off. A model selection sent with Auto on (service layer, M5: the legacy interface sends
   * its ChairAI model with Auto) is written only while no operation holds the task, so a stage that is
   * running keeps its model; while one does, the whole request is refused as a duplicate advance and
   * nothing changes. Auto off selects no model: a model id sent with it is not applied.
   */
  async setAuto(enabled: boolean, origin: OperationOrigin = "user", options: { modelId?: string | null; clearBoundary?: boolean } = {}): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("Auto setting", origin);
    if (foreign) return foreign;
    const withModel = enabled === true && options.modelId !== undefined;
    const problems = [
      ...(typeof enabled !== "boolean" ? [{ location: "Auto setting: enabled", value: shown(enabled), acceptable: "true or false" }] : []),
      ...(withModel && modelIdProblem(options.modelId, "Auto setting: modelId") ? [modelIdProblem(options.modelId, "Auto setting: modelId")!] : []),
      ...(options.clearBoundary !== undefined && typeof options.clearBoundary !== "boolean" ? [{ location: "Auto setting: clearBoundary", value: shown(options.clearBoundary), acceptable: "true or false" }] : []),
      ...(options.clearBoundary === true && enabled !== true ? [{ location: "Auto setting: clearBoundary", value: shown(options.clearBoundary), acceptable: "clear a boundary only with explicit Auto on" }] : []),
    ];
    if (problems.length) return this.rejectInput(origin, combinedProblem(problems));
    const model = withModel ? (options.modelId === null ? null : options.modelId!.trim()) : undefined;
    if (options.clearBoundary === true) {
      const runtime = taskRuntime(this.root);
      let interrupted = false;
      const interrupt = () => { interrupted = true; };
      runtime.pauseListeners.add(interrupt); runtime.stopListeners.add(interrupt);
      try { return await this.exclusive(origin, "Auto on with boundary release", async () => {
        const interruptedResult = async (): Promise<OperationResult> => {
          const request = await checkpoint(this.store, this.now(), "before_send");
          return { view: request ? await this.describe(await this.applyUserControl(await this.store.readState(), request)) : await this.getState() };
        };
        const state = await this.store.readState();
        if (interrupted) return interruptedResult();
        if (state.openCall || state.machine.kind === "executing" || state.machine.kind === "technical_pause")
          return this.rejectInput(origin, { location: "Auto setting: clearBoundary", value: state.machine.kind,
            acceptable: "an idle task without an open or unknown call; finish or resolve it before Auto on" });
        await updateControl(this.store, () => this.now(), control => {
          if (interrupted) return;
          control.auto = true; control.stopAfterStageId = null; control.request = "none";
          if (model !== undefined) control.modelId = model;
        });
        if (interrupted) return interruptedResult();
        runtime.requested = null;
        if (state.machine.kind === "waiting_user" && ["stop_boundary", "user_paused", "user_stopped"].includes(state.machine.reason))
          await this.setMachine(state, { kind: "waiting_user", reason: "between_stages" });
        return interrupted ? interruptedResult() : { view: await this.getState() };
      }); } finally { runtime.pauseListeners.delete(interrupt); runtime.stopListeners.delete(interrupt); }
    }
    if (model === undefined || (await readControl(this.store, this.now())).modelId === model) {
      await updateControl(this.store, () => this.now(), control => { control.auto = enabled; });
      return { view: await this.getState() };
    }
    const release = tryLease(this.root, "internal");
    if (!release) return this.rejectBusy(origin, "Auto setting with a model selection");
    try { await updateControl(this.store, () => this.now(), control => { control.auto = enabled; control.modelId = model; }); }
    finally { release(); }
    return { view: await this.getState() };
  }

  /**
   * User setting (service layer, M5: PUT run-config): round cap, writing reserve, hard request budget
   * and model selection together. Every value is checked first and every problem is reported in one
   * rejection; when all can be used they are written in one change of control.json, so a refused
   * change never leaves part of it saved.
   */
  async setRunSettings(input: RunSettingsInput, origin: OperationOrigin = "user", options: { costCurrency?: string | null } = {}): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("run configuration", origin);
    if (foreign) return foreign;
    const problems = runSettingsProblems(input ?? {});
    if (problems.length) return this.rejectInput(origin, combinedProblem(problems));
    // M12a review fix batch 2: the currency the cost values are given in; the service passes the one its request was checked against
    // (a run configuration may declare the currency in the same request), otherwise the one the declared prices name now.
    const currency = options.costCurrency !== undefined ? options.costCurrency : givesCostValue(input) ? await this.currencyNow() : null;
    await updateControl(this.store, () => this.now(), control => {
      if (input.roundCap !== undefined) control.roundCap = input.roundCap as number;
      applyBudgetSettings(control, input, currency);
      if (input.modelId !== undefined) control.modelId = input.modelId === null ? null : (input.modelId as string).trim();
    });
    return { view: await this.getState() };
  }

  /** User setting: a hard request budget (null: none). Counted usage is never reset. */
  async setRequestLimit(limit: number | null, origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("request budget setting", origin);
    if (foreign) return foreign;
    if (!isNonNegativeLimit(limit)) return this.rejectInput(origin, { location: "request budget setting: requestLimit", value: shown(limit), acceptable: "a non-negative integer, or null for no hard budget" });
    await updateControl(this.store, () => this.now(), control => { control.requestLimit = limit; });
    return { view: await this.getState() };
  }

  /**
   * User setting: the stop boundary (charter 9.3). null removes it. The run waits after the named
   * stage is delivered, on every path, until the boundary is changed; changing it while the run waits
   * there lets the next Continue (or Auto) proceed.
   */
  async setStopBoundary(stageId: StageId | null, origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("stop boundary setting", origin);
    if (foreign) return foreign;
    if (stageId !== null && !isStageId(stageId))
      return this.rejectInput(origin, { location: "stop boundary setting: stopAfterStageId", value: shown(stageId), acceptable: "a navigator stage id (for example research_target_contract), or null for no boundary" });
    await updateControl(this.store, () => this.now(), control => { control.stopAfterStageId = stageId; });
    await this.applyBoundaryIfIdle().catch(() => undefined);
    return { view: await this.getState() };
  }

  /** While no operation runs, shows the boundary at once: a run that now waits at it, or no longer does. */
  private async applyBoundaryIfIdle(): Promise<void> {
    const release = tryLease(this.root, "internal");
    if (!release) return; // the running operation applies it before the next stage sends anything
    try {
      const locked = await this.store.tryWithLock(async () => {
        const state = await this.store.readState();
        if (state.machine.kind !== "waiting_user" || !["between_stages", "stop_boundary"].includes(state.machine.reason)) return;
        if (await this.boundaryHolds(state)) await this.enterStopBoundary(state);
        else if (state.machine.reason === "stop_boundary") await this.setMachine(state, { kind: "waiting_user", reason: "between_stages" });
      });
      if (locked.acquired) await this.recordLockNotes(locked.lockNotes);
    } finally { release(); }
  }

  /**
   * User setting (service layer, M5): the model later calls use (control.modelId); null returns to the
   * configured model, which is the manual channel when the service configures none. A call already
   * handed to its author keeps its channel; a prepared call goes through the model selected when it is sent.
   */
  async setModel(modelId: string | null, origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("model selection", origin);
    if (foreign) return foreign;
    const problem = modelIdProblem(modelId);
    if (problem) return this.rejectInput(origin, problem);
    await updateControl(this.store, () => this.now(), control => { control.modelId = modelId === null ? null : modelId.trim(); });
    return { view: await this.getState() };
  }

  /**
   * Startup scan (service layer, M5; charter 4): a delivery record written before the engine stopped,
   * whose stage position was not updated, is applied now, without calling a model and without starting
   * anything else. Nothing happens when the run is paused, stopped or technically paused, or when the
   * current stage has no saved delivery record.
   */
  async applySavedDelivery(origin: OperationOrigin = "driver"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("applying a saved delivery", origin);
    if (foreign) return foreign;
    return this.exclusive(origin, "applying a saved delivery", async () => ({ view: (await this.withLocalRetry("applying a saved delivery", async () => {
      const state = await this.store.readState();
      const stageId = state.position.stageId;
      if (!stageId || state.machine.kind !== "waiting_user" || state.machine.reason !== "between_stages") return this.describe(state);
      if (await checkpoint(this.store, this.now(), "before_commit")) return this.describe(state);
      const record = await this.store.readOptionalJson<DeliveryRecord>(deliveryPaths(stageId).delivery);
      if (!record) return this.describe(state);
      return this.describe(await this.commit(state, record));
    }))! }));
  }

  /** User setting: supplementary rounds per stage and the writing reserve (requests kept for writing under the request budget). */
  async setRunConfig(input: { roundCap?: number; writingReserveRequests?: number | null }, origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("run configuration", origin);
    if (foreign) return foreign;
    if (input?.roundCap !== undefined && !isCount(input.roundCap))
      return this.rejectInput(origin, { location: "run configuration: roundCap", value: shown(input.roundCap), acceptable: "a non-negative integer (the same cap applies to every stage)" });
    if (input?.writingReserveRequests !== undefined && !isNonNegativeLimit(input.writingReserveRequests))
      return this.rejectInput(origin, { location: "run configuration: writingReserveRequests", value: shown(input.writingReserveRequests), acceptable: "a non-negative integer, or null for no writing reserve" });
    await updateControl(this.store, () => this.now(), control => {
      if (input.roundCap !== undefined) control.roundCap = input.roundCap;
      if (input.writingReserveRequests !== undefined) control.writingReserveRequests = input.writingReserveRequests;
    });
    return { view: await this.getState() };
  }

  /**
   * Appends a user addition to the user goal record (run/user-goal.md), with its time; the record goes
   * verbatim with every later request. Nothing already in the record is changed. The record is written
   * whole to a temporary file and then replaces the old one, so a crash or a full disk leaves either the
   * record before the addition or the record with the whole addition, never half an addition, and a
   * request composed meanwhile reads one of the two. It does not take the task lease or lock: the
   * user may add to the record while the run works (charter 9.3); additions of this process are
   * written one after another.
   */
  async appendUserGoal(text: string, origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("user goal addition", origin);
    if (foreign) return foreign;
    if (typeof text !== "string" || !text.trim())
      return this.rejectInput(origin, { location: "user goal addition: text", value: shown(text), acceptable: "the addition as non-empty text" });
    const addition = Buffer.from(userGoalAddition(text, this.now()), "utf8");
    const runtime = taskRuntime(this.root);
    const write = runtime.goalWrites.catch(() => undefined).then(async () => {
      const current = await this.store.exists(USER_GOAL_PATH) ? await this.store.readBytes(USER_GOAL_PATH) : Buffer.alloc(0);
      await this.store.writeText(USER_GOAL_PATH, Buffer.concat([current, addition]));
    });
    runtime.goalWrites = write;
    await write;
    await this.log.activityBestEffort({ kind: "user_goal_addition", stageId: await this.currentStageId(), detail: `The user added ${Buffer.byteLength(text)} bytes to ${USER_GOAL_PATH}.` });
    return { view: await this.getState() };
  }

  // ---------------------------------------------------------------- M10a: redo and edits

  /** The context of redo.ts: the machine state after a redo is the stop boundary when it holds at the stage before. */
  private redoContext(): RedoContext {
    return { store: this.store, log: this.log, calls: this.calls, now: () => this.now(), beforeStep: this.options.hooks?.beforeRedoStep,
      machineAfter: async state => (await this.boundaryHolds(state) ? { kind: "waiting_user", reason: "stop_boundary" } : { kind: "waiting_user", reason: "between_stages" }) };
  }

  /**
   * The user's limited redo of the stage just delivered (charter 4; redo.ts): only the most recently delivered
   * stage, and only while the next stage has not sent any call. It holds the task (lease and lock) and the edit
   * queue. The intent is written first; the steps follow in order, and a failure before the revision-record entry
   * is rolled back at once (the redo then did not happen), one after it leaves the intent to be completed at the
   * next operation or at restart. Calls and usage are never touched. Nothing is sent: the stage runs again at the
   * next Continue (or Auto, when it is on).
   */
  async redoStage(stageId: unknown, origin: OperationOrigin = "user"): Promise<RedoOperationResult> {
    const foreign = await this.foreignFlowGate("redo", origin);
    if (foreign) return foreign;
    if (!isStageId(stageId))
      return this.rejectInput(origin, { location: "redo: stageId", value: shown(stageId), acceptable: "the navigator id of the most recently delivered stage (for example research_target_contract)" });
    return this.exclusive(origin, "redo", () => onEditQueueOf(this.root, () => this.redoLocked(stageId, origin)));
  }

  private async redoLocked(stageId: StageId, origin: OperationOrigin, revisionNote?: string): Promise<RedoOperationResult> {
    const context = this.redoContext();
    let intent: RedoIntent;
    try {
      const state = await this.store.readState();
      const availability = await redoAvailability(this.store, this.calls, state, stageId);
      if (!availability.available)
        return this.rejectInput(origin, { location: "redo: stageId", value: `${stageId} (${availability.reason})`,
          acceptable: `the most recently delivered stage${availability.stageId ? ` (${availability.stageId})` : ""} while the next stage has not sent any call; after that, revise in the current stage or create a linked run` });
      intent = await planRedo(context, state, stageId, origin, revisionNote);
      await this.store.writeJson(REDO_INTENT_PATH, intent);
    } catch (error) {
      return { view: await this.getState(), redo: { status: "not_started", detail: `The redo could not start (${describeError(error)}); nothing was changed.` } };
    }
    const label = `${stageId} (${intent.redoId})`;
    try {
      const state = await completeRedo(context, intent);
      const detail = `The user redid ${label}; the delivery of ${intent.deliveredAt ?? "(time not recorded)"} is kept under ${intent.historyDirectory}/, the research note is the version of ${intent.researchNote.restoreFrom}, and the stage is delivered again at the next Continue.`;
      await this.log.eventBestEffort({ kind: "redo", class: "user_action", origin, stageId, redoId: intent.redoId, detail });
      await this.log.activityBestEffort({ kind: "redo", stageId, detail });
      return { view: await this.describe(state), redo: { status: "completed", redoId: intent.redoId, historyDirectory: intent.historyDirectory, detail } };
    } catch (error) {
      const failure = describeError(error);
      let past: boolean | null;
      try { past = await redoPastNoReturn(this.store, intent); } catch { past = null; }
      if (past === false) {
        try {
          await rollBackRedo(context, intent, failure);
          const detail = `The redo of ${label} could not be completed (${failure}); it was rolled back, and nothing of it is in effect.`;
          await this.log.activityBestEffort({ kind: "redo", stageId, detail });
          return { view: await this.getState(), redo: { status: "rolled_back", redoId: intent.redoId, detail } };
        } catch (rollback) {
          const detail = `The redo of ${label} could not be completed (${failure}) nor rolled back (${describeError(rollback)}); it is rolled back at the next operation or at restart.`;
          await this.log.activityBestEffort({ kind: "redo", stageId, detail });
          return { view: await this.getState(), redo: { status: "pending", redoId: intent.redoId, detail } };
        }
      }
      const detail = `The redo of ${label} is recorded${past === null ? " (or may be)" : " (its revision-record entry is written)"}, but a later step failed (${failure}); it is ${past === null ? "completed or rolled back" : "completed"} at the next operation or at restart.`;
      await this.log.activityBestEffort({ kind: "redo", stageId, detail });
      return { view: await this.getState(), redo: { status: "pending", redoId: intent.redoId, detail } };
    }
  }

  /**
   * A user edit of an authoritative file saved as a new version (charter 4; edits.ts): the research note, or the
   * body or a file of a delivered stage. It does not take the task lease (the user may edit while the run works);
   * it runs on the edit queue, with the external-edit check and any redo. editor: user (default) or test-driver.
   * The research note is refused while a call of the current stage is open with its request composed, or while the
   * engine is executing (composing, sending, committing): that call's delivery would replace the edit unseen. An open
   * call not composed yet (a run paused between a tool round and its next request) composes after the edit.
   */
  async editFile(input: EditInput, origin: OperationOrigin = "user"): Promise<EditOperationResult> {
    const foreign = await this.foreignFlowGate("edit", origin);
    if (foreign) return foreign;
    const outcome = await saveUserEdit(this.store, this.log, async () => {
      const state = await this.store.readState();
      const open = state.openCall;
      const composing = open !== null && (state.machine.kind === "executing" || await this.store.exists(callPaths(open.callId).meta));
      return { delivered: state.position.delivered, stageId: state.position.stageId, openCall: open && composing ? { callId: open.callId } : null };
    }, input ?? {} as EditInput, this.now());
    if (outcome.kind === "problem") return this.rejectInput(origin, combinedProblem(outcome.problems));
    return { view: await this.getState(), edit: outcome };
  }

  /** Test and service helper: advances stage by stage while Auto is on and the run waits between stages. */
  async runAuto(maxOperations = 60): Promise<OperationResult> {
    let last: OperationResult = { view: await this.getState() };
    for (let count = 0; count < maxOperations; count++) {
      const view = await this.getState();
      if (!view.control.auto || view.machine.kind !== "waiting_user" || !AUTO_STARTS_FROM.includes(view.machine.reason)) return { view };
      last = await this.advance("auto");
      if (last.rejection) return last;
    }
    return last;
  }

  // ---------------------------------------------------------------- answers and exits

  /** Imports the answer for the call that waits for it (manual author), with the declared author kind. */
  async importManualAnswer(input: { callId: string; text: string; declaredAuthorKind?: string }, origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate("answer import", origin);
    if (foreign) return foreign;
    const problem = importInputProblem(input, "answer import");
    if (problem) return this.rejectInput(origin, problem);
    return this.exclusive(origin, "answer import", () => this.importLocked(input, origin, false));
  }

  private async importLocked(input: { callId: string; text: string; declaredAuthorKind?: string }, origin: OperationOrigin, viaExit: boolean): Promise<OperationResult> {
    let state: RunState;
    try { state = await this.store.readState(); }
    catch (error) { if (error instanceof StorageIoError) return { view: await this.technicalPauseNow("storage_io", error.message) }; throw error; }
    const open = state.openCall;
    const meta = open ? await this.calls.readMeta(open.callId) : null;
    const answered = open ? await this.calls.hasAnswer(open.callId) : false;
    const unknownPause = state.machine.kind === "technical_pause" && state.machine.cause === "call_outcome_unknown";
    const waiting = meta && !answered && ((meta.status === "sent" && meta.channel === "manual")
      || ((viaExit || unknownPause) && (meta.status === "unknown" || meta.status === "sent_after_stop")));
    if (!open || !meta || open.callId !== input.callId || !waiting) {
      const value = !open ? "no call of the current stage is open"
        : open.callId !== input.callId ? `the answer names call ${input.callId}`
          : answered ? `call ${input.callId} already has a saved answer`
            : `call ${input.callId} has status ${meta?.status ?? "not prepared"}`;
      const rejection = await rejectOperation(this.log, "answer-not-for-open-call", origin, {
        stageId: state.position.stageId, location: `answer import for call ${input.callId}`, value,
        acceptable: open && !answered ? `an answer for call ${open.callId}` : "no answer can be imported at this point",
      });
      return { view: await this.getState(), rejection };
    }
    if (unknownPause && !viaExit) await this.recordExit("import_manual_answer", "call_outcome_unknown", state.position.stageId);
    const author = { kind: input.declaredAuthorKind?.trim() || "manual", declared: true as const };
    // The raw answer is saved first; the stage step then resolves an unknown outcome and commits it.
    const failed = await this.withLocalRetry("answer import", async () => {
      if (!await this.calls.hasAnswer(meta.callId)) await this.calls.saveAnswer(meta, { text: input.text, finishReason: "manual" }, { author });
      return null;
    });
    if (failed) return { view: failed };
    return this.runStage();
  }

  private async recordExit(exitId: PauseExitId, cause: TechnicalPauseCause, stageId: StageId | null): Promise<void> {
    await this.log.eventBestEffort({ kind: "exit", class: "user_action", exitId, cause, stageId, detail: `User chose exit ${exitId}.` });
    await this.log.activityBestEffort({ kind: "exit", stageId, detail: `${cause}: ${exitId}` });
  }

  /** Executes one exit of the current technical pause. Each exit works on its own; none needs another first. */
  async executeExit(exitId: PauseExitId, input: ExitInput = {}, origin: OperationOrigin = "user"): Promise<OperationResult> {
    const foreign = await this.foreignFlowGate(`exit ${exitId}`, origin, exitId);
    if (foreign) return foreign;
    return this.exclusive(origin, `exit ${exitId}`, () => this.exitLocked(exitId, input ?? {}, origin), false);
  }

  private async exitLocked(exitId: PauseExitId, input: ExitInput, origin: OperationOrigin): Promise<OperationResult> {
    // An exit of a pause left by a failed restart recovery repeats the recovery first. When the
    // recovery now completes and changes the task state, the exit ends there with the new state.
    if (!this.recovered) {
      const before = await this.store.readState().catch(() => null);
      await this.recoverLocked();
      if (this.recovered && before?.machine.kind === "technical_pause" && before.machine.exits.includes(exitId)) {
        const after = await this.store.readState().catch(() => null);
        if (after && JSON.stringify(after.machine) !== JSON.stringify(before.machine)) {
          await this.recordExit(exitId, before.machine.cause, before.position.stageId);
          return { view: await this.describe(after) };
        }
      }
    }
    let state: RunState;
    try { state = await this.store.readState(); }
    catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      if (exitId === "continue_with_limitation") {
        await this.recordExit(exitId, "storage_io", null);
        const failed = await this.withLocalRetry("rebuilding run/state.json", async () => { await this.rebuildStateFromDeliveries(error.message); return null; });
        if (failed) return { view: failed };
        return this.runStage({ tolerant: true });
      }
      if (exitId === "retry") return this.runStage();
      const rejection = await rejectOperation(this.log, "exit-not-offered", origin, {
        stageId: null, location: `exit ${exitId}`, value: "run/state.json cannot be read; the storage_io pause offers retry, continue_with_limitation",
        acceptable: "one of: retry, continue_with_limitation",
      });
      return { view: await this.getState(), rejection };
    }
    const view = await this.describe(state);
    if (view.machine.kind !== "technical_pause" || !view.machine.exits.includes(exitId)) {
      const rejection = await rejectOperation(this.log, "exit-not-offered", origin, {
        stageId: state.position.stageId, location: `exit ${exitId}`,
        value: view.machine.kind === "technical_pause" ? `the current pause (${view.machine.cause}) offers ${view.machine.exits.join(", ")}` : `the task is not in a technical pause (${view.machine.kind})`,
        acceptable: view.machine.kind === "technical_pause" ? `one of: ${view.machine.exits.join(", ")}` : "no exit; continue normally",
      });
      return { view: await this.getState(), rejection };
    }
    const problem = exitInputProblem(exitId, input);
    if (problem) return this.rejectInput(origin, problem);
    const { cause, detail } = view.machine;
    await this.recordExit(exitId, cause, state.position.stageId);
    if (exitId === "import_manual_answer")
      return this.importLocked({ callId: input.callId!, text: input.text!, declaredAuthorKind: input.declaredAuthorKind }, origin, true);
    const original = state;
    const ended = await this.withLocalRetry(`exit ${exitId}`, () => this.applyExit(exitId, input, original, cause, detail));
    if (ended) return { view: ended };
    // After a local exception, continuing with a limitation degrades the open call (or the next one):
    // its request is composed part by part and its answer is delivered whole without splitting.
    const degradedCall = exitId === "continue_with_limitation" && cause === "local_exception" ? original.openCall?.callId ?? DEGRADED_NEXT_CALL : undefined;
    return this.runStage({ tolerant: exitId === "continue_with_limitation", ...(degradedCall ? { degradedCall } : {}) });
  }

  /** The exit's own change; null when the stage step runs next, a view when the exit ends the operation. Safe to repeat. */
  private async applyExit(exitId: PauseExitId, input: ExitInput, original: RunState, cause: TechnicalPauseCause, detail: string): Promise<EngineView | null> {
    let state = original;
    const notes: LocalNote[] = [];
    const openMeta = () => (state.openCall ? this.calls.readMeta(state.openCall.callId) : Promise.resolve(null));
    switch (exitId) {
      case "retry_after_config_change":
      case "retry_with_larger_model":
        if (input.modelId && isReviewStage(state.position.stageId) && await readReviewerModel(this.store) !== null) {
          // M11a (charter 8.1): the review stage's call went to the reviewer model the run configuration chose; the model given
          // with the exit replaces that choice (the author model is unchanged), so the retried call goes to the model the user gave.
          await writeReviewerModel(this.store, input.modelId.trim(), this.now());
          notes.push({ kind: "reviewer_model", at: this.now(), text: `The reviewer model was changed to ${input.modelId.trim()} with exit ${exitId}; the author model is unchanged.` });
          if (state.requestShape !== "full") {
            notes.push({ kind: "request_shape", at: this.now(), text: `The reviewer model was changed to ${input.modelId.trim()} (exit ${exitId}); the request shape ${state.requestShape}, reduced for the previous model, was set back to full for the new model.` });
            state = { ...state, requestShape: "full" };
          }
        } else if (input.modelId) {
          await updateControl(this.store, () => this.now(), control => { control.modelId = input.modelId!.trim(); });
          // The shape was reduced because the previous model rejected the request; the new model has
          // rejected nothing yet, so its first request is sent in full (charter 5, 9.1).
          if (state.requestShape !== "full") {
            notes.push({ kind: "request_shape", at: this.now(), text: `The model was changed to ${input.modelId.trim()} (exit ${exitId}); the request shape ${state.requestShape}, reduced for the previous model, was set back to full for the new model.` });
            state = { ...state, requestShape: "full" };
          }
        }
        break;
      case "shrink_materials_and_retry": state = { ...state, requestShape: "reduced" }; break;
      case "materials_as_paths_and_retry": state = { ...state, requestShape: "paths" }; break;
      case "retry_after_check":
      case "continue_with_limitation_new_call":
      case "retry_wrapup": {
        // The old call keeps its status and files; it records how it was resolved, and the stage continues with a new call.
        const meta = await openMeta();
        if (meta) await this.calls.setStatus(meta, meta.status, { resolution: { exit: exitId, at: this.now() } });
        if (exitId === "continue_with_limitation_new_call" && meta) notes.push({ kind: "limitation", at: this.now(),
          text: `Call ${meta.callId} had an unknown outcome (${meta.status}); it was recorded as a limitation and the stage continued with a new call.` });
        // retry_wrapup sends the wrap-up request again (no tools), with the incomplete answer so far; the other exits a new request of the same kind.
        state = exitId === "retry_wrapup" && meta
          ? { ...state, openCall: { callId: newCallId(), stageId: meta.stageId, plan: { purpose: "wrapup", wrapUpReason: "retry_wrapup", incompleteAnswerOf: meta.callId } } }
          : { ...state, openCall: meta ? { callId: newCallId(), stageId: meta.stageId, plan: freshPlan(meta.plan) } : null };
        break;
      }
      case "continue_with_limitation":
        // The next stage step runs tolerant: unreadable inputs, delivery records and call files are set aside with notes.
        notes.push({ kind: "limitation", at: this.now(), text: `Recorded as a limitation after a ${cause} pause: ${detail}` });
        if ((await this.readIdentity()).kind === "unreadable") state = { ...state, identityUnverifiedAccepted: true };
        try { await readControl(this.store, this.now()); }
        catch (error) {
          if (!(error instanceof StorageIoError)) throw error;
          const kept = await this.preserveUnreadable(CONTROL_PATH);
          // The stop boundary, the round cap and the writing reserve lived only in control.json. The
          // boundary is replaced conservatively, so the run never passes a boundary the user set
          // (charter 9.3): it waits after the last delivered stage, or after the current stage when
          // that stage has already sent a request, until the user confirms or changes the boundary.
          // M12a part B (decision D17): so is the budget, so the run never spends what the user did not
          // allow (charter 7.1, 9.2): the hard request budget is the requests sent so far, and the next
          // request pauses as hard_budget until the user states the budget (exit adjust_budget); the
          // cost and time budgets and the writing reserves are none. M12a part B2 (review of part B1, finding 2): the requests sent are
          // counted as the gate before each request counts them (budget.ts readUsage), so the next request is the one that pauses.
          const sent = (await readUsage(this.store, await this.modelPrices())).calls.sent;
          const replacement: ControlFile = { ...defaultControl(this.now()), requestLimit: sent, costLimit: null, timeLimitMs: null,
            writingReserveRequests: null, writingReserveCost: null, writingReserveTimeMs: null };
          replacement.stopAfterStageId = await this.conservativeBoundary(state);
          const explanation: LocalNote = { kind: "limitation", at: this.now(), text: `control.json could not be read (${error.message}); ${kept ? `its bytes were kept as ${kept}. ` : ""}`
            + `Exit continue_with_limitation writes a replacement after this note is saved (if that write does not complete, the run is in a storage_io pause again): `
            + `no pause request, Auto off, a hard request budget of ${replacement.requestLimit} (the requests sent so far, so that the next request waits as hard_budget until the budget is stated again with exit adjust_budget; a budget set before is not known), `
            + `no cost or time budget, the configured model, the default round cap of ${replacement.roundCap} and no writing reserve (a round cap or writing reserve set before is not known); `
            + (replacement.stopAfterStageId ? `the stop boundary is set to ${replacement.stopAfterStageId}, so the run waits there until the user confirms or changes it (a boundary set before is not known).`
              : "no stop boundary (every stage is delivered).") };
          notes.push(explanation);
          // M12a review fix batch 3 (finding 8): the explanation is saved before the replacement is written, first the note in
          // run/state.json (only the note is added there; the exit's other changes are written at its end), then the activity record, which
          // the hard_budget pause that follows needs since it names only the budget (decision D17). A failed write or a crash after the
          // replacement therefore never leaves the budget and the boundary the engine set unexplained: repeating the exit then finds
          // control.json readable and adds no note of its own. The note is worded to stay true when the replacement is not written.
          await this.store.writeState({ ...original, pendingNotes: mergeNotes(original.pendingNotes, [explanation]), updatedAt: this.now() });
          await this.log.activityBestEffort({ kind: "limitation", stageId: state.position.stageId, detail: explanation.text });
          await this.store.writeJson(CONTROL_PATH, replacement);
        }
        break;
      case "adjust_budget": {
        // M12a part B (decision D15). A call prepared and never sent states the budget of its preparation: it is set aside as withheld
        // (never counted, never sent; the stage continues with its plan) and composed again with the adjusted budget. It is set aside
        // first, so a failure before the budget is written never leaves it to be sent as it was: the next request is composed anew, and
        // the run pauses again until the budget is written. Any other open call is unchanged. M12a review fix batch 2: a cost value is
        // kept with the currency the declared prices name now, read before anything is changed (a price file that cannot be read fails the
        // exit as a storage error, never a currency guessed).
        const currency = givesCostValue(input) ? await this.currencyNow() : null;
        const meta = await openMeta();
        if (meta?.status === "prepared") {
          const text = `Call ${meta.callId} was prepared and not sent when the hard budget was reached; exit adjust_budget set it aside (not sent, not counted), and the stage continues with a new call composed with the adjusted budget.`;
          await this.calls.setStatus(meta, "no_response_confirmed", { notSent: true, confirmedFailure: { kind: "withheld" }, outcomeDetail: `Not sent: ${text}` });
          await this.log.activityBestEffort({ kind: "budget_adjusted", stageId: state.position.stageId, detail: text });
        }
        // The budget values given, written together in one change of control.json; usage is never reset.
        await updateControl(this.store, () => this.now(), control => { applyBudgetSettings(control, input, currency); });
        break;
      }
      case "register_incomplete_delivery": {
        const meta = await openMeta();
        if (!meta || meta.status !== "received") throw new Error("No saved answer is available to register as an incomplete delivery.");
        state = { ...state, machine: { kind: "executing", activity: "committing" }, updatedAt: this.now() };
        await this.store.writeState(state);
        return this.deliver(state, meta, true);
      }
      default: // retry, restart_with_matching_build_and_retry, refresh_frontend: repeat the original operation
        break;
    }
    // A derived pause (identity) is not in run/state.json; only a persisted pause or a new note is written.
    if (state.machine.kind === "technical_pause" || notes.length || state !== original) {
      state = { ...state, machine: state.machine.kind === "technical_pause" ? { kind: "waiting_user", reason: "between_stages" } : state.machine,
        pendingNotes: mergeNotes(state.pendingNotes, notes), updatedAt: this.now() };
      await this.store.writeState(state);
    }
    return null;
  }

  /**
   * Keeps the bytes of an unreadable engine file next to it before it is replaced. A file that
   * cannot be read at all leaves nothing to keep; a copy that cannot be written stops the
   * replacement (StorageIoError), so readable bytes are never lost.
   */
  private async preserveUnreadable(relative: string): Promise<string | null> {
    const copy = `${relative.replace(/\.json$/, "")}.unreadable-${this.now().replace(/[:.]/g, "-")}.json`;
    let bytes: string;
    try { bytes = await this.store.readText(relative); } catch { return null; }
    await this.store.writeText(copy, bytes);
    return copy;
  }

  /**
   * A stop boundary that holds a run whose boundary could not be read: after the last delivered stage
   * when the current stage has sent nothing yet (the run waits at once), else after the current stage
   * (the run finishes the stage it is in, then waits). null only when every stage is delivered.
   */
  private async conservativeBoundary(state: RunState): Promise<StageId | null> {
    const current = state.position.stageId;
    if (!current) return null;
    const last = state.position.delivered.at(-1);
    const sent = (await this.calls.stageCalls(current)).some(meta => meta.status !== "prepared" && meta.status !== "no_response_confirmed");
    return last && !sent ? last : current;
  }

  /**
   * storage_io exit continue_with_limitation when run/state.json cannot be read: the position is
   * rebuilt from the saved delivery records (the continuous prefix whose files are all on disk).
   */
  private async rebuildStateFromDeliveries(detail: string): Promise<RunState> {
    const delivered: StageId[] = [];
    let last: DeliveryRecord | null = null;
    // M10a part B: a linked run's inherited prefix is read from its inheritance record (inherited/ is read-only and written once).
    const inherited = (await readLinkedRun(this.store))?.inheritedStages.map(stage => stage.stageId) ?? [];
    for (const stage of LIGHTWEIGHT_STAGES.slice(inherited.length)) {
      const record = await this.store.readOptionalJson<DeliveryRecord>(deliveryPaths(stage.id).delivery).catch(() => null);
      if (!record || record.stageId !== stage.id || (await missingDeliveryFiles(this.store, record).catch(() => ["(unreadable)"])).length) break;
      delivered.push(stage.id);
      last = record;
    }
    await this.preserveUnreadable("run/state.json");
    if (last) await this.store.writeText(RESEARCH_NOTE_PATH, await this.store.readText(last.researchNote.path));
    const now = this.now();
    const next = nextStageAfter(delivered, inherited);
    const state: RunState = {
      ...initialRunState(now),
      machine: next ? { kind: "waiting_user", reason: "between_stages" } : { kind: "flow_complete" },
      position: { stageId: next, delivered, ...(inherited.length ? { inherited } : {}) },
      pendingNotes: [{ kind: "limitation", at: now,
        text: `run/state.json could not be read (${detail}). The stage position was rebuilt from the saved delivery records (${delivered.length} delivered); an open call of the current stage was set aside and a new call is prepared.` }],
    };
    await this.store.writeState(state);
    return state;
  }

  /** Stage delivery directory, for callers that list delivered files. */
  static stageDirectory(stageId: StageId): string { return stageDirectory(stageId); }
}
