// lw -> lw linked runs (implementation plan M10a item 5, moved forward from M14 because the charter's "choose another
// candidate" (3.2) and the checkpoint restore both rest on it; charter 11; file-handoff.md section 29).
//
// A linked run is a new task created from any saved stage boundary of a lightweight task (the origin), whatever the
// origin's later state: no pass or terminal mark is asked for; the last stage is no boundary, since no stage follows it (M13a, the
// coordinator's ruling on part D's N15: the plan refuses it; ruling on part E's T14: the view's boundaries list it as not available,
// with the same reason). The origin is only read, never written (not even a
// rejection record). What is inherited:
//   - the stages up to the boundary: their delivery directories, reading versions, redo history and every call of
//     those stages (with the tool receipts of its operations);
//   - the files registered in the origin before its next stage prepared its first call (the cutoff), and the
//     append-only records of the origin up to the cutoff (the revision record by its index, run/*.jsonl by line time);
//   - the research-note versions of those stages, the anchor when Research Contract is inherited, the user goal record;
//   - for an origin that is itself a linked run, what it had inherited (stages, calls and files at their paths, the
//     rest under inherited/earlier/<origin>/).
// New links additionally carry optional bounded historical record/receipt/entrypoint snapshots named by the
// inherited deliveries or pre-boundary registered outputs. They never become this task's execution records;
// missing evidence is disclosed, and neither current code nor an external ancestor is substituted.
// Records after the boundary are listed, not exported. Verification inconsistencies (a sha256 that differs from the
// one recorded, a record chain that does not hold) are limits: shown in the preview, written into the inheritance
// list, and the bytes are exported as they are. Only a real read failure of the origin (not a missing file, not a
// link the store refuses) keeps a linked run from being created.
//
// Creation (atomic): everything is written in a staging directory .lw-<uuid>.linking-<uuid>/ of the tasks root, in
// order: 1 run/link-intent.json (pending); 2 the inherited files into inherited.staging-<uuid>/; 3 INHERITANCE.md,
// inheritance.json, lineage.json and manifest.json there; 4 that directory renamed to inherited/ (read-only from then
// on: the store refuses every write there); 5 the task files (identity with linkedFrom, controls with Auto off, the
// user goal record prefilled from the origin's, an empty research note, rounds, the anchor when due, service records; since
// the M11a review, chunk 4, also the reviewer model and the execution configuration, by default the origin's);
// 6 the revision record's first entry, the locally generated linked-run creation record; 7 the registry part and an
// activity line; 8 run/state.json, waiting_user(linked_run_created); 9 the intent completed; 10 the staging directory
// renamed to lw-<uuid>. A failure at any step removes the staging directory; after a crash, recoverLinkStaging (at
// service start) completes a staging directory whose intent is completed and removes every other one (one it cannot
// remove is left for the next start and reported, never failing the start: M10a review, batch 2), so a half-made
// linked run or a half-written inherited/ never appears under a task name. Nothing is sent: the run waits for the user
// with Auto off, and its first request carries the inheritance list and the prefilled user goal record (request.ts).
//
// M10a review, batch 2: a boundary whose redo is pending (run/redo-intent.json) is not offered; a creation may carry the
// boundary stage's delivery time its preview showed (boundaryDeliveredAt) and is refused when the stage was delivered
// again since; the files registered in the origin before the cutoff are listed in inheritance.json (registeredFiles, at
// their paths in inherited/, with the task that registered them), so the linked run's requests offer them (request.ts).
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { amountText, budgetMargin, costCurrencyMismatch, currencyForSaving, NO_DECLARED_PRICES, readUsage, type ModelPricesReading, type TaskUsage } from "./budget.js";
import { deliveryPaths, writeRegistry, type DeliveryRecord } from "./commit.js";
import { defaultControl } from "./control.js";
import { RunLog } from "./events.js";
import { DEFAULT_PROGRAM_OUTPUT_BYTES, EXECUTION_CONFIG_PATH, readExecutionConfigStrict, type ExecutionConfig } from "./executionConfig.js";
import { currentBuildIdentity, newTaskIdentity, TASK_ID_PATTERN, type BuildIdentity, type TaskIdentity } from "./identity.js";
import {
  EARLIER_DIRECTORY, HISTORICAL_JUDGEMENT, INHERITANCE_LIST_PATH, INHERITANCE_RECORD_PATH, INHERITED_DIRECTORY, LINEAGE_PATH, LINK_INTENT_PATH, MANIFEST_PATH,
  consumptionCost, consumptionElapsed, consumptionRequests, consumptionRequestReasons, FIGURES_BEFORE_BUDGET, inheritedRegisteredFilesOf, readLinkedRun, validatedStoredOrigin, type ConsumptionFigures, type KnownConsumptionFigures, type InheritanceLimit, type InheritanceRecord,
  type InheritedRegisteredFile, type InheritedStage, type LinkConsumption, type LinkedRunCharge, type NewRunConfig, type NewRunExecution,
} from "./linkedRunRecords.js";
import {
  ANCHOR_PATH, ANCHOR_STAGE, INITIAL_RESEARCH_NOTE_VERSION, RESEARCH_NOTE_PATH, USER_GOAL_META_PATH, USER_GOAL_PATH, userGoalAddition, userGoalRecord, type UserGoalMeta,
} from "./researchRecords.js";
import { appendRevisionEntry, REVISION_INDEX_PATH, type RevisionIndexEntry } from "./revisionRecord.js";
import { readReviewerModel, RUN_CONFIG_PATH, writeReviewerModel } from "./reviewer.js";
import { emptyRounds, ROUNDS_PATH } from "./rounds.js";
import { pendingRedo, REDO_HISTORY_PATH, REDO_INTENT_PATH } from "./redoHistory.js";
import { CALL_ID_PATTERN, initialRunState } from "./state.js";
import { isStageId, LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, stageLabel, type StageId } from "./stages.js";
import { FileRunStore, normalizeTaskPath, StorageIoError, type StoreOptions } from "./store.js";
import type { CallMeta, ControlFile, RunState } from "./types.js";
import { FILE_REGISTRY_PATH, foldFileRegistry, type FileRegistryLine } from "./userFiles.js";
import { collectHistoricalEvidence, historicalEvidenceOf, HISTORICAL_EXECUTION_DIRECTORY, HISTORICAL_EXECUTION_LIMITS, reconcileHistoricalEvidence, type HistoricalExecutionEvidence } from "./historicalExecutionEvidence.js";

export const LINK_STAGING_PATTERN = /^\.(lw-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.linking-[0-9a-f-]{36}$/;
/** Append-only records of the origin cut at the boundary (line time <= cutoff); the revision record is cut by its index. */
const LINE_RECORDS = ["run/files.jsonl", "run/reading.jsonl", "run/edits.jsonl", "run/events.jsonl", "run/activity.jsonl", "run/redo-history.jsonl"] as const;
/** Directories of the origin's inherited/ whose entries keep their paths in the new inherited/ (they are per stage, call, operation or file id). */
const PER_ID_DIRECTORIES = new Set(["stages", "presentations", "calls", "tool-receipts", "sources", "uploads", "working", "history", "auditable-history"]);

/** A real read failure of the origin: the linked run is not created (charter 11). */
export class LinkReadFailure extends Error {
  constructor(readonly relativePath: string, cause: unknown) {
    super(`${relativePath} of the origin task could not be read (${cause instanceof Error ? cause.message : String(cause)}); no linked run was created and the origin was not changed.`, { cause });
    this.name = "LinkReadFailure";
  }
}

export interface LinkInputProblem { location: string; value: string; acceptable: string }
export interface LinkSettingsInput {
  boundaryStageId?: unknown; modelId?: unknown; requestLimit?: unknown; roundCap?: unknown; writingReserveRequests?: unknown; stopAfterStageId?: unknown; userGoalAddition?: unknown;
  /**
   * The delivery time of the boundary stage as the preview showed it (previewOf boundaryDeliveredAt; M10a review, batch 2):
   * a creation that gives it is refused when the stage was delivered again since (a redo), so what is created is what
   * the user confirmed. Optional; the page always sends it.
   */
  boundaryDeliveredAt?: unknown;
  /**
   * M11a review (chunk 4; charter 8.1, 11): the reviewer model of the new run's review stages, or null for its author model.
   * Absent: the origin's current choice (service/run-config.json), which the preview names.
   */
  reviewerModelId?: unknown;
  /**
   * M12a part B2 (decision D18): the new run's cost budget (in the currency of the declared prices) and time budget (milliseconds of
   * active time), each a value or null for none; absent: derived from the origin's (what it leaves after the origin's use and what the
   * origin's other linked runs hold). Its writing reserves of cost and time; absent: the origin's.
   */
  costLimit?: unknown; timeLimitMs?: unknown; writingReserveCost?: unknown; writingReserveTimeMs?: unknown;
}
// Append only (M12a part B2 adds the cost and time budgets and their writing reserves).
const SETTINGS_KEYS = ["boundaryStageId", "modelId", "requestLimit", "roundCap", "writingReserveRequests", "stopAfterStageId", "userGoalAddition", "boundaryDeliveredAt", "reviewerModelId",
  "costLimit", "timeLimitMs", "writingReserveCost", "writingReserveTimeMs"] as const;

export type FileKind = "stage" | "presentation" | "history" | "call" | "receipt" | "registered" | "record" | "version" | "goal" | "anchor" | "identity" | "earlier" | "inherited";
export interface PlannedFile {
  originPath: string;
  /** Path inside the new task (always under inherited/). */
  target: string;
  kind: FileKind;
  size: number;
  /** A record cut at the boundary: only its first cutTo bytes are exported. */
  cutTo?: number;
  /** A sha256 the origin recorded for these bytes, and where. */
  expected?: { sha256: string; against: string };
  rewriteContent?: { artifactId: string; fieldPath: (string | number)[]; encoding: "utf8" | "json" };
  /** Optional historical evidence uses whole bounded bytes; failure does not replace them or block creation. */
  historicalEvidence?: { limitBytes: number };
}

export interface LinkPlan {
  legacy?: InheritanceRecord["legacy"];
  origin: InheritanceRecord["origin"] & { title: string | null };
  boundary: InheritanceRecord["boundary"];
  cutoff: string | null;
  inheritedStages: InheritedStage[];
  files: PlannedFile[];
  limits: InheritanceLimit[];
  records: InheritanceRecord["records"];
  afterBoundary: InheritanceRecord["afterBoundary"];
  consumption: LinkConsumption;
  newRun: NewRunConfig;
  researchNoteAtBoundary: string | null;
  anchor: string | null;
  userGoal: string | null;
  originGoalMeta: UserGoalMeta | null;
  userGoalAddition: string | null;
  /** The origin's lineage (lineage.json of an origin that is itself a linked run), for the new lineage. */
  originLineage: LineageRecord | null;
  /** The registered files the linked run's requests offer, at their paths in inherited/ (M10a review, batch 2). */
  registeredFiles: InheritedRegisteredFile[];
  bytes: number;
  historicalExecutionEvidence?: HistoricalExecutionEvidence;
}

export interface LineageRecord {
  schemaVersion: 1;
  legacyAncestors?: NonNullable<InheritanceRecord["legacy"]>["lineage"];
  /** Oldest first; the last entry is this task's own origin link. */
  links: { taskId: string; originTaskId: string; boundaryStageId: StageId; createdAt: string }[];
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const shown = (value: unknown) => (value === undefined ? "(missing)" : JSON.stringify(value) ?? String(value));
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const stageNumberText = (stageId: StageId) => String(stageIndex(stageId) + 1).padStart(2, "0");
const stamp = (at: string) => at.replace(/[^0-9A-Za-z]/g, "");

/**
 * How a read of the origin failed: missing; refused by the store (a link, junction or odd entry); unusable (read, but not a
 * record this engine can use); or a real I/O failure (an operating-system error other than a missing path), which alone
 * keeps a linked run from being created.
 */
export function readOutcome(error: unknown): "missing" | "refused" | "unusable" | "io" {
  const cause = error instanceof StorageIoError ? error.cause : error;
  const code = (cause as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT" || code === "ENOTDIR") return "missing";
  if (code === "EISDIR") return "refused";
  if (typeof code === "string") return "io";
  if (/Symbolic links and junctions|parent is not a directory|Not a regular file|Invalid task-relative path|Path must be relative/.test(errorText(cause))) return "refused";
  return "unusable";
}

/** Reads origin bytes; missing or refused paths are limits (null), a real I/O failure blocks creation. */
async function readOrigin(store: Pick<FileRunStore, "readBytes">, relative: string, limits: InheritanceLimit[] | null, what = "file"): Promise<Buffer | null> {
  try { return await store.readBytes(relative); }
  catch (error) {
    const outcome = readOutcome(error);
    if (outcome === "io" || outcome === "unusable") throw new LinkReadFailure(relative, error);
    limits?.push({ kind: outcome === "missing" ? "missing_file" : "not_exported", path: relative,
      detail: outcome === "missing" ? `The ${what} ${relative} is not on disk in the origin; it is not inherited.` : `The ${what} ${relative} was not read (${errorText(error)}); it is not inherited.` });
    return null;
  }
}

/** The size of an origin file (0 when it is gone or refused; a real I/O failure blocks creation). */
async function sizeOf(store: FileRunStore, relative: string): Promise<number> {
  try { return await store.fileSize(relative); }
  catch (error) { if (readOutcome(error) === "io") throw new LinkReadFailure(relative, error); return 0; }
}

async function readOriginJson<T>(store: FileRunStore, relative: string, limits: InheritanceLimit[] | null, what: string): Promise<{ value: T | null; bytes: Buffer | null }> {
  const bytes = await readOrigin(store, relative, limits, what);
  if (!bytes) return { value: null, bytes: null };
  try { return { value: JSON.parse(bytes.toString("utf8")) as T, bytes }; }
  catch (error) {
    limits?.push({ kind: "broken_chain", path: relative, detail: `The ${what} ${relative} could not be parsed (${errorText(error)}); it is exported as it is and not used.` });
    return { value: null, bytes };
  }
}

/**
 * M11a review (chunk 4; charter 8.1, 11): the run settings the origin keeps in service/ (which is not inherited): its reviewer
 * model (service/run-config.json; null: none chosen) and its saved execution configuration (service/execution-config.json;
 * null: none saved, the defaults apply). A file that cannot be used is a limit (the preview shows it and the setting falls back
 * to none); a real read failure blocks creation, as for every origin read.
 */
async function originServiceSettings(store: FileRunStore, limits: InheritanceLimit[]): Promise<{ reviewerModelId: string | null; execution: NewRunExecution | null }> {
  const unusable = (relative: string, what: string, fallback: string) => (error: unknown) => {
    if (readOutcome(error) === "io") throw new LinkReadFailure(relative, error);
    limits.push({ kind: "broken_chain", path: relative, detail: `The origin's ${what} ${relative} could not be used (${errorText(error)}); ${fallback}` });
    return null;
  };
  const reviewerModelId = await readReviewerModel(store)
    .catch(unusable(RUN_CONFIG_PATH, "run configuration", "the new run's review stages use its author model unless a reviewer model is given."));
  const config = await readExecutionConfigStrict(store)
    .catch(unusable(EXECUTION_CONFIG_PATH, "execution configuration", "the new run starts without one (the detected interpreter and the default limits)."));
  const execution = config?.saved
    ? { pythonExecutable: config.pythonExecutable, workingDirectory: config.workingDirectory, timeoutMs: config.timeoutMs, outputBytes: config.outputBytes ?? DEFAULT_PROGRAM_OUTPUT_BYTES } : null;
  return { reviewerModelId, execution };
}

/** Every regular file below a directory of the origin (paths relative to the task); links and odd entries are limits. */
async function walk(store: FileRunStore, directory: string, limits: InheritanceLimit[], skip: (relative: string) => boolean = () => false): Promise<{ path: string; size: number }[]> {
  const found: { path: string; size: number }[] = [];
  let kind: Awaited<ReturnType<FileRunStore["pathKind"]>>;
  try { kind = await store.pathKind(directory); }
  catch (error) {
    if (readOutcome(error) === "io") throw new LinkReadFailure(directory, error);
    limits.push({ kind: "not_exported", path: directory, detail: `${directory} was not read (${errorText(error)}); it is not inherited.` });
    return found;
  }
  if (kind === "missing") return found;
  if (kind !== "directory") { limits.push({ kind: "not_exported", path: directory, detail: `${directory} is not a directory in the origin; it is not inherited.` }); return found; }
  let names: string[];
  try { names = await store.list(directory); }
  catch (error) { throw new LinkReadFailure(directory, error); }
  for (const name of names) {
    const child = `${directory}/${name}`;
    // Temporary files of atomic writes and lock claims are never task files.
    if (/^\..+\.[0-9a-f-]{36}\.tmp$/i.test(name) || skip(child)) continue;
    let childKind: Awaited<ReturnType<FileRunStore["pathKind"]>>;
    try { childKind = await store.pathKind(child); }
    catch (error) {
      if (readOutcome(error) === "io") throw new LinkReadFailure(child, error);
      limits.push({ kind: "not_exported", path: child, detail: `${child} was not read (${errorText(error)}); it is not inherited.` });
      continue;
    }
    if (childKind === "directory") found.push(...await walk(store, child, limits, skip));
    else if (childKind === "file") {
      try { found.push({ path: child, size: await store.fileSize(child) }); }
      catch (error) { if (readOutcome(error) === "io") throw new LinkReadFailure(child, error); }
    } else if (childKind !== "missing") limits.push({ kind: "not_exported", path: child, detail: `${child} is not a regular file; it is not inherited.` });
  }
  return found;
}

/** The time a record line was written (at, or requestedAt of a redo-history line), or null. */
function lineTime(line: string): string | null {
  try {
    const value = JSON.parse(line) as { at?: unknown; requestedAt?: unknown };
    return typeof value.at === "string" ? value.at : typeof value.requestedAt === "string" ? value.requestedAt : null;
  } catch { return null; }
}

/** The byte length of an append-only record up to the first line written after the cutoff (the whole file without a cutoff). */
function cutLines(bytes: Buffer, cutoff: string | null): { cutTo: number; linesAfter: number } {
  if (cutoff === null) return { cutTo: bytes.length, linesAfter: 0 };
  let start = 0;
  let cutTo: number | null = null;
  let linesAfter = 0;
  while (start < bytes.length) {
    const newline = bytes.indexOf(10, start);
    const end = newline < 0 ? bytes.length : newline + 1;
    const time = lineTime(bytes.subarray(start, end).toString("utf8").trim());
    if (cutTo === null && time !== null && time > cutoff) cutTo = start;
    if (cutTo !== null && bytes.subarray(start, end).toString("utf8").trim()) linesAfter++;
    start = end;
  }
  return { cutTo: cutTo ?? bytes.length, linesAfter };
}


/**
 * Two accounts added up (a linked run's origin and what the origin had inherited; shown, never a budget). M12a part B2: the cost and the
 * active time are added while both are known (and the costs are in one currency); otherwise the sum is not known and says why. Figures
 * recorded before M12a part B have neither.
 */
function addFigures(one: ConsumptionFigures, other: ConsumptionFigures | null): ConsumptionFigures {
  if (!other) return { ...one };
  const reasons = (figures: ConsumptionFigures, item: "cost" | "time") =>
    (figures.unknown ? figures.unknown[item] : (item === "cost" ? figures.cost : figures.elapsedMs) === undefined ? [FIGURES_BEFORE_BUDGET] : []);
  const [oneCost, otherCost] = [consumptionCost(one), consumptionCost(other)];
  const currencies = [...new Set([one.currency, other.currency].filter((currency): currency is string => typeof currency === "string"))];
  const costReasons = [...reasons(one, "cost"), ...reasons(other, "cost"), ...(currencies.length > 1 ? [`the costs are in different currencies (${currencies.join(", ")})`] : [])];
  const [oneTime, otherTime] = [consumptionElapsed(one), consumptionElapsed(other)];
  const [oneRequests, otherRequests] = [consumptionRequests(one), consumptionRequests(other)], requestReasons = [...new Set([...consumptionRequestReasons(one), ...consumptionRequestReasons(other)])];
  const withoutUsage = (figures: ConsumptionFigures) => typeof figures.callsWithoutUsage === "number" && Number.isSafeInteger(figures.callsWithoutUsage) && figures.callsWithoutUsage >= 0 ? figures.callsWithoutUsage : null;
  const [oneWithoutUsage, otherWithoutUsage] = [withoutUsage(one), withoutUsage(other)];
  return { requestsSent: oneRequests === null || otherRequests === null ? null : oneRequests + otherRequests, callRecords: one.callRecords + other.callRecords, inputTokens: one.inputTokens === null || other.inputTokens === null ? null : one.inputTokens + other.inputTokens,
    outputTokens: one.outputTokens === null || other.outputTokens === null ? null : one.outputTokens + other.outputTokens, callsWithoutUsage: oneWithoutUsage === null || otherWithoutUsage === null ? null : oneWithoutUsage + otherWithoutUsage,
    ...(one.historicalUsageUnknown || other.historicalUsageUnknown ? { historicalUsageUnknown: true } : {}),
    cost: oneCost !== null && otherCost !== null && currencies.length <= 1 ? oneCost + otherCost : null, currency: currencies.length === 1 ? currencies[0] : null,
    manualCalls: (one.manualCalls ?? 0) + (other.manualCalls ?? 0), elapsedMs: oneTime !== null && otherTime !== null ? oneTime + otherTime : null,
    unknown: { ...(requestReasons.length ? { requests: requestReasons } : {}), cost: [...new Set(costReasons)], time: [...new Set([...reasons(one, "time"), ...reasons(other, "time")])] } };
}

/**
 * The consumption figures of a task's usage (M12a part B2: budget.ts readUsage, so this account and the budget the engine judges are one
 * reading of the same records): the requests counted toward a budget (an unreadable record counts), every call record, the provider's
 * tokens where it reported both counts, the cost at the prices declared now and the active time, each null when not known, with why.
 */
export function consumptionOf(usage: TaskUsage): KnownConsumptionFigures {
  return { requestsSent: usage.calls.sent, callRecords: usage.calls.records, inputTokens: usage.tokens.input, outputTokens: usage.tokens.output,
    callsWithoutUsage: usage.tokens.callsWithoutUsage, cost: usage.cost.amount, currency: usage.cost.currency, manualCalls: usage.cost.manualCalls,
    elapsedMs: usage.time.activeMs, unknown: { cost: usage.cost.reasons, time: usage.time.reasons } };
}

/**
 * The consumption of a task's own calls (every call record: sent ones count toward a budget; usage where the provider gave it).
 * M12a part B2: a wrapper of budget.ts readUsage (the records are read and judged as the engine's hard budget reads them; a record
 * that is not one this engine wrote counts as sent; a listing of calls/ that fails is a storage error). prices: the prices declared now.
 */
export async function ownConsumption(store: FileRunStore, prices: ModelPricesReading = NO_DECLARED_PRICES): Promise<KnownConsumptionFigures> {
  return consumptionOf(await readUsage(store, prices));
}

/**
 * The saved stage boundaries of a task: the stages it inherited (a linked run) and the stages it delivered, in order.
 * A linked run can be created after any of them from the last inherited one on; earlier ones are created from the task
 * that delivered them (its lineage names it). The last stage (Final Report) is listed as not available, with the reason the plan
 * gives when it refuses it (M13a, the coordinator's rulings on part D's N15 and part E's T14: the page disables its "Create linked
 * run from here…" by this, as for the other boundaries that are not available). It is checked before a pending redo, whose reason
 * passes, while this one does not. An inherited Final Report cannot occur: no linked run can be created after it (N15; before N15
 * the creation threw while writing its run state).
 */
export async function linkBoundaries(store: FileRunStore): Promise<{ stageId: StageId; inherited: boolean; available: boolean; reason: string }[]> {
  const state = await store.readState().catch(() => null);
  const link = await readLinkedRun(store).catch(() => null);
  const redo = await pendingRedo(store).catch(() => null);
  const inherited = state?.position.inherited ?? link?.inheritedStages.map(stage => stage.stageId) ?? [];
  const delivered = state?.position.delivered ?? [];
  return [...inherited.map((stageId, index) => {
    const last = index === inherited.length - 1;
    return { stageId, inherited: true, available: last,
      reason: last ? "the boundary where this linked run starts: its inherited stages are inherited again" : `${deliveredInOf(link, stageId)}; create a linked run after this stage from that task` };
  }), ...delivered.map(stageId => isLastStage(stageId)
    ? { stageId, inherited: false, available: false, reason: `${noStageAfter(stageId)}; create one after an earlier stage` }
    : redo && stageIndex(stageId) >= stageIndex(redo.stageId)
      ? { stageId, inherited: false, available: false, reason: pendingRedoText(redo) }
      : { stageId, inherited: false, available: true, reason: "a saved stage boundary of this task" })];
}

/** The last stage of the flow (Final Report): no stage follows it, so it is no boundary of a linked run (M13a, ruling on part D's N15). */
const isLastStage = (stageId: StageId): boolean => stageIndex(stageId) === LIGHTWEIGHT_STAGES.length - 1;
/** Why the last stage is no boundary: the plan's refusal (problemsOf) and the view's boundaries say it in the same words. */
const noStageAfter = (stageId: StageId): string => `a linked run goes on with the stage after its boundary, and no stage follows ${stageLabel(stageId)}`;

/**
 * A redo whose intent is pending (M10a review, batch 2): its stage is still listed as delivered, but its delivery may be in
 * history/ already, and the next operation of the task completes the redo (the stage is then not delivered) or rolls it
 * back. A boundary at or after that stage is not offered until then.
 */
function pendingRedoText(redo: { redoId: string; stageId: StageId }): string {
  return `a redo of ${stageLabel(redo.stageId)} is pending (${redo.redoId}): it is completed or rolled back at the next operation of this task (Continue or Resume; Pause alone does not) or at a restart, and the boundary is available once it has been`;
}

/**
 * Where an inherited stage was delivered (M10a review, batch 1): the task that delivered it, which is earlier than this
 * task's own origin in a chain of linked runs (the inheritance record carries deliveredInTask for each stage).
 */
function deliveredInOf(link: InheritanceRecord | null, stageId: StageId): string {
  const deliveredIn = link?.inheritedStages.find(stage => stage.stageId === stageId)?.deliveredInTask ?? null;
  const origin = link?.origin.taskId ?? null;
  if (deliveredIn && origin && deliveredIn !== origin) return `delivered in ${deliveredIn} (inherited from it through ${origin})`;
  return `delivered in ${deliveredIn ?? origin ?? "the origin task"}, and inherited from it`;
}

/** Call ids a redo of the stage superseded (the origin's run/redo-history.jsonl); lines that cannot be used are skipped. */
async function supersededByRedoOf(store: FileRunStore, stageId: StageId): Promise<Set<string>> {
  const bytes = await readOrigin(store, REDO_HISTORY_PATH, null);
  const superseded = new Set<string>();
  for (const line of (bytes?.toString("utf8") ?? "").split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as { stageId?: unknown; supersededCallIds?: unknown };
      if (value.stageId === stageId && Array.isArray(value.supersededCallIds)) for (const callId of value.supersededCallIds) if (typeof callId === "string") superseded.add(callId);
    } catch { /* not a line of this record */ }
  }
  return superseded;
}

export type { LinkedRunCharge };

/** A sum of parts any of which may not be known (null). */
const knownSum = (parts: readonly (number | null)[]): number | null => parts.reduce<number | null>((sum, part) => (sum === null || part === null ? null : sum + part), 0);
/** What a linked run holds of an item of its origin's budget: its own budget, or what it used when that is more, or what it used without a budget; not known when its use is not. */
const holding = (limit: number | null, used: number | null): number | null => (used === null ? null : limit === null ? used : Math.max(limit, used));
const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * The linked runs already created from a task (task.json linkedFrom, among the tasks next to it), with what each holds of
 * that task's hard request budget (M10a review, batch 1; charter 11: a derived run does not get round a budget the user
 * set): its own hard budget (or what it and its own linked runs sent, when that is more), or, without a hard budget, the
 * requests it and its own linked runs sent. A task that cannot be read is left out. M12a part B2 (decision D18): the same for
 * the cost (at the prices declared now) and the active time; a run whose use of one of them is not known (an unknown usage, a
 * task that cannot be read) holds a part of it that is not known.
 */
export async function linkedRunCharges(tasksRoot: string | readonly string[], originTaskId: string, prices: ModelPricesReading = NO_DECLARED_PRICES): Promise<LinkedRunCharge[]> {
  // A storage-layout change cannot hide a linked child's reservation or actual use. Keep the
  // source directory of every id, rather than rebuilding it from just the new-task root.
  const roots = [...new Set((typeof tasksRoot === "string" ? [tasksRoot] : tasksRoot).map(root => path.resolve(root)))];
  const locations = new Map<string, string>();
  for (const root of roots) {
    let names: string[];
    try { names = await fs.readdir(root); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
    for (const name of names.filter(item => TASK_ID_PATTERN.test(item)).sort()) {
      if (locations.has(name)) throw new Error(`Lightweight task ${name} exists in more than one task root; linked-run accounting was not guessed.`);
      locations.set(name, path.join(root, name));
    }
  }
  const children = new Map<string, string[]>();
  for (const [name, root] of [...locations].filter(([name]) => name !== originTaskId).sort(([a], [b]) => a.localeCompare(b))) {
    const from = await linkedFromOf(new FileRunStore(root)).catch(() => null);
    if (from) children.set(from.taskId, [...(children.get(from.taskId) ?? []), name]);
  }
  const ownOf = new Map<string, KnownConsumptionFigures | null>();
  const family = async (taskId: string, seen: Set<string>): Promise<{ sent: number; cost: number | null; timeMs: number | null }> => {
    if (seen.has(taskId)) return { sent: 0, cost: 0, timeMs: 0 };
    seen.add(taskId);
    if (!ownOf.has(taskId)) ownOf.set(taskId, await ownConsumption(new FileRunStore(locations.get(taskId)!)).catch(() => null));
    const own = ownOf.get(taskId) ?? null;
    const parts = [{ sent: own?.requestsSent ?? 0, cost: own ? consumptionCost(own) : null, timeMs: own ? consumptionElapsed(own) : null }];
    for (const child of children.get(taskId) ?? []) parts.push(await family(child, seen));
    return { sent: parts.reduce((sum, part) => sum + part.sent, 0), cost: knownSum(parts.map(part => part.cost)), timeMs: knownSum(parts.map(part => part.timeMs)) };
  };
  const charges: LinkedRunCharge[] = [];
  for (const taskId of children.get(originTaskId) ?? []) {
    const control = await new FileRunStore(locations.get(taskId)!).readOptionalJson<ControlFile>("control.json").catch(() => null);
    const requestLimit = isCount(control?.requestLimit) ? control!.requestLimit as number : null;
    const costLimit = isAmount(control?.costLimit) ? control!.costLimit : null;
    const timeLimitMs = isCount(control?.timeLimitMs) ? control!.timeLimitMs as number : null;
    const used = await family(taskId, new Set([originTaskId]));
    // M12a review fix batch 2 (findings 9 and 12): a cost budget read in another currency than the prices are declared in now cannot be
    // compared with a cost at those prices: what the run holds of the cost is not known, and the note says why.
    const mismatch = costLimit === null ? null : costCurrencyMismatch(typeof control?.costCurrency === "string" ? control.costCurrency : null, prices);
    charges.push({ taskId, requestLimit, requestsSent: used.sent, charged: requestLimit === null ? used.sent : Math.max(requestLimit, used.sent),
      costLimit, costUsed: used.cost, costCharged: mismatch ? null : holding(costLimit, used.cost), ...(mismatch ? { costCurrencyMismatch: mismatch } : {}),
      timeLimitMs, timeUsedMs: used.timeMs, timeChargedMs: holding(timeLimitMs, used.timeMs) });
  }
  return charges;
}

/**
 * The default cost or time budget of a linked run (decision D18; charter 11: a linked run does not get round a budget the user set):
 * none when the origin has none; otherwise what the origin's budget leaves after its own use and what its linked runs hold, or 0 when
 * either is not known (the note says why, so the user can give the budget explicitly). The note is shown by the preview. M12a review fix
 * batch 11: what the budget leaves is budget.ts budgetMargin, the figure the budget itself judges by (the limit, the use and what is held
 * each to 10 decimals, then subtracted), so an origin whose cost budget is reached leaves 0 at any limit. While model-prices.json exists
 * and cannot be read (origin.pricesUnreadable), no cost value can be saved (createLinkedRun fails as a storage error before anything is
 * staged), so the note says the creation fails until the file can be read again, not to give the budget explicitly.
 */
function derivedBudget(item: "cost" | "time", limit: number | null, used: number | null, unknown: string[], held: number | null, charges: LinkedRunCharge[], originId: string,
  currency: string | null, origin: { currencyMismatch: string | null; readIn: string | null; pricesUnreadable?: boolean } = { currencyMismatch: null, readIn: currency }): { value: number | null; note: string | null } {
  if (limit === null) return { value: null, note: null };
  const name = item === "cost" ? "cost budget" : "time budget (active time)";
  const amount = (value: number) => amountText(item, value, currency);
  // M12a review fix batch 2 (findings 9 and 12): the origin's cost budget is shown in the currency it is read in; read in another one than
  // the prices are declared in now, nothing can be subtracted from it: 0 by default, and the note says why.
  const given = `${originId}'s ${name} is ${amountText(item, limit, origin.readIn)}`;
  // M12a review fix batch 11: with the price file unreadable even this 0 cannot be saved, and only the API can leave the cost budget out.
  if (origin.currencyMismatch && origin.pricesUnreadable)
    return { value: 0, note: `${name}: 0 by default: ${given}, but it was ${origin.currencyMismatch}; creating this linked run fails until model-prices.json can be read again `
      + "(or, through the API only, with an explicit costLimit: null, no cost budget, and no writingReserveCost value): no cost value can be saved while the currency the prices are declared in is not known." };
  if (origin.currencyMismatch)
    return { value: 0, note: `${name}: 0 by default: ${given}, but it was ${origin.currencyMismatch}; give the linked run's ${name} explicitly.` };
  if (used === null)
    return { value: 0, note: `${name}: 0 by default: ${given}, but what it used is not known (${unknown.join("; ") || "no reason was recorded"}); give the linked run's ${name} explicitly.` };
  if (held === null) {
    const unheld = charges.filter(run => (item === "cost" ? run.costCharged : run.timeChargedMs) === null);
    const runs = unheld.filter(run => !(item === "cost" && run.costCurrencyMismatch)).map(run => run.taskId);
    const clauses = [
      ...(runs.length ? [`what its linked run${runs.length === 1 ? "" : "s"} ${runs.join(", ")} used is not known`] : []),
      ...(item === "cost" ? unheld.filter(run => run.costCurrencyMismatch).map(run => `the cost budget of its linked run ${run.taskId} was ${run.costCurrencyMismatch}`) : []),
    ];
    return { value: 0, note: `${name}: 0 by default: ${given}, but ${clauses.join("; ")}; give the linked run's ${name} explicitly.` };
  }
  // A cost is rounded to 10 decimals, so the subtraction of decimal amounts leaves no binary residue in the budget. M12a review fix batch
  // 11: as the budget judges (budgetMargin: each amount to 10 decimals first; before, the difference was rounded after, so the origin
  // reached at a half-step limit, 0.30000000005 of 0.3 used, left 1e-10 here while its own budget left nothing).
  const value = Math.max(0, budgetMargin(item, limit, used, held));
  return { value, note: `${name}: ${amount(value)} by default: ${given}, less the ${amount(used)} it used${item === "cost" ? " (at the prices declared now)" : ""}`
    + `${charges.length ? ` and the ${amount(held)} its linked runs hold` : ""}.` };
}

function problemsOf(input: LinkSettingsInput, prefix: readonly StageId[]): LinkInputProblem[] {
  const problems: LinkInputProblem[] = [];
  for (const key of Object.keys(input)) if (!(SETTINGS_KEYS as readonly string[]).includes(key))
    problems.push({ location: `linked run: ${key}`, value: shown(key), acceptable: `one or more of ${SETTINGS_KEYS.join(", ")}` });
  if (!isStageId(input.boundaryStageId)) problems.push({ location: "linked run: boundaryStageId", value: shown(input.boundaryStageId), acceptable: "the navigator stage id after which the linked run starts" });
  if (input.modelId !== undefined && input.modelId !== null && (typeof input.modelId !== "string" || !input.modelId.trim()))
    problems.push({ location: "linked run: modelId", value: shown(input.modelId), acceptable: "a model id as non-empty text, or null for the configured model" });
  if (input.reviewerModelId !== undefined && input.reviewerModelId !== null && (typeof input.reviewerModelId !== "string" || !input.reviewerModelId.trim()))
    problems.push({ location: "linked run: reviewerModelId", value: shown(input.reviewerModelId), acceptable: "a model id as text for the review stages, or null for the author model" });
  if (input.requestLimit !== undefined && input.requestLimit !== null && !isCount(input.requestLimit))
    problems.push({ location: "linked run: requestLimit", value: shown(input.requestLimit), acceptable: "a non-negative integer, or null for no hard request budget" });
  if (input.roundCap !== undefined && !isCount(input.roundCap)) problems.push({ location: "linked run: roundCap", value: shown(input.roundCap), acceptable: "a non-negative integer" });
  if (input.writingReserveRequests !== undefined && input.writingReserveRequests !== null && !isCount(input.writingReserveRequests))
    problems.push({ location: "linked run: writingReserveRequests", value: shown(input.writingReserveRequests), acceptable: "a non-negative integer, or null" });
  // M12a part B2 (decision D18): the cost and time budgets and their writing reserves, with the rule and wording of the run settings.
  for (const [key, whole, acceptable] of [
    ["costLimit", false, "a non-negative number in the currency of the declared model prices, or null for no cost budget"],
    ["timeLimitMs", true, "a non-negative integer number of milliseconds of active time, or null for no time budget"],
    ["writingReserveCost", false, "a non-negative number in the currency of the declared model prices, or null for no writing reserve of cost"],
    ["writingReserveTimeMs", true, "a non-negative integer number of milliseconds, or null for no writing reserve of time"],
  ] as const) {
    const value = input[key];
    if (value !== undefined && value !== null && !(whole ? isCount(value) : isAmount(value))) problems.push({ location: `linked run: ${key}`, value: shown(value), acceptable });
  }
  if (input.stopAfterStageId !== undefined && input.stopAfterStageId !== null && !isStageId(input.stopAfterStageId))
    problems.push({ location: "linked run: stopAfterStageId", value: shown(input.stopAfterStageId), acceptable: "a navigator stage id, or null for no stop boundary" });
  if (input.userGoalAddition !== undefined && input.userGoalAddition !== null && (typeof input.userGoalAddition !== "string" || input.userGoalAddition.length > 100_000))
    problems.push({ location: "linked run: userGoalAddition", value: shown(typeof input.userGoalAddition === "string" ? `${input.userGoalAddition.length} characters` : input.userGoalAddition),
      acceptable: "text of at most 100000 characters appended to the prefilled user goal record, or no value" });
  if (input.boundaryDeliveredAt !== undefined && input.boundaryDeliveredAt !== null && typeof input.boundaryDeliveredAt !== "string")
    problems.push({ location: "linked run: boundaryDeliveredAt", value: shown(input.boundaryDeliveredAt),
      acceptable: "the delivery time of the boundary stage as the preview showed it (boundaryDeliveredAt of the preview), or no value" });
  if (isStageId(input.boundaryStageId)) {
    const index = stageIndex(input.boundaryStageId);
    if (index >= prefix.length)
      problems.push({ location: "linked run: boundaryStageId", value: shown(input.boundaryStageId),
        acceptable: prefix.length ? `a saved stage boundary of this task: one of ${prefix.join(", ")}` : "a saved stage boundary; this task has none yet (no stage is delivered or inherited)" });
    // M13a (the coordinator's ruling on part D's N15): a linked run goes on with the stage after its boundary, and none follows the last
    // stage. Refused here, with the other problems of the input, before anything is staged (before, the creation threw at writing its
    // run state: a run that has delivered every stage is flow_complete, never waiting for the user). The view's boundaries list it as not
    // available with the same words (linkBoundaries; ruling on part E's T14).
    else if (isLastStage(input.boundaryStageId))
      problems.push({ location: "linked run: boundaryStageId", value: shown(input.boundaryStageId),
        acceptable: `a saved stage boundary before ${stageLabel(input.boundaryStageId)}: ${noStageAfter(input.boundaryStageId)} (one of ${prefix.slice(0, -1).join(", ")})` });
  }
  return problems;
}

/**
 * The plan of a linked run from a boundary of the origin (read-only: the preview is this plan). It reads the origin's
 * records and the files that carry a recorded sha256; what it cannot verify, or what does not hold, is a limit. A
 * problem with the input is returned as problems; a real read failure throws LinkReadFailure.
 */
export async function planLinkedRun(originRoot: string, input: LinkSettingsInput, options: { now: string; busy?: boolean; title?: string | null; originStore?: FileRunStore;
  /** Where the origin's other linked runs are looked for (default: the directory that holds the origin). */
  tasksRoot?: string;
  /** All current and historical task roots whose linked descendants still hold the origin's budget. */
  taskRoots?: readonly string[];
  /** M12a part B2 (decisions D14, D18): the model prices declared now, by which the costs of the origin and its linked runs are computed (default: none). */
  prices?: ModelPricesReading }): Promise<{ problems: LinkInputProblem[] } | { plan: LinkPlan }> {
  // The origin is only read (tests may pass a store that fails reads, to show that a real read failure blocks creation).
  const store = options.originStore ?? new FileRunStore(originRoot);
  const limits: InheritanceLimit[] = [];
  const identity = (await readOriginJson<TaskIdentity>(store, "task.json", limits, "task identity")).value;
  const originId = path.basename(path.resolve(originRoot));
  // The origin's position: its state, else (unreadable) its inheritance record and delivery records.
  let state: RunState | null = null;
  try { state = await store.readState(); }
  catch (error) {
    if (readOutcome(error) === "io") throw new LinkReadFailure("run/state.json", error);
    limits.push({ kind: "origin_state", path: "run/state.json", detail: `The origin's run/state.json could not be used (${errorText(error)}); its saved stages were taken from its delivery records.` });
  }
  const originLink = await readLinkedRun(store).catch(error => {
    if (readOutcome(error) === "io") throw new LinkReadFailure(INHERITANCE_RECORD_PATH, error);
    limits.push({ kind: "broken_chain", path: INHERITANCE_RECORD_PATH, detail: `The origin's ${INHERITANCE_RECORD_PATH} could not be used (${errorText(error)}).` });
    return null;
  });
  const originInherited: StageId[] = state?.position.inherited ?? originLink?.inheritedStages.map(stage => stage.stageId) ?? [];
  let originDelivered: StageId[] = state?.position.delivered ?? [];
  if (!state) {
    originDelivered = [];
    for (const stage of LIGHTWEIGHT_STAGES.slice(originInherited.length)) {
      if (!await store.exists(deliveryPaths(stage.id).delivery).catch(() => false)) break;
      originDelivered.push(stage.id);
    }
  }
  const prefix = [...originInherited, ...originDelivered];
  const problems = problemsOf(input, prefix);
  const boundaryStageId = input.boundaryStageId as StageId;
  if (!problems.length && stageIndex(boundaryStageId) < originInherited.length - 1)
    problems.push({ location: "linked run: boundaryStageId", value: shown(boundaryStageId),
      acceptable: `a boundary from ${originInherited.at(-1)} on: stages before it are inherited by this task; ${boundaryStageId} was ${deliveredInOf(originLink, boundaryStageId)}; create a linked run after ${boundaryStageId} from that task` });
  // A redo whose intent is pending (M10a review, batch 2; its stage is the origin's last delivered one): the stage's files
  // may be in history/ already, and whether it stays delivered is decided at the next operation. A boundary before it is
  // not concerned (its records are cut before that stage's first call).
  let redo: { redoId: string; stageId: StageId } | null = null;
  try { redo = await pendingRedo(store); }
  catch (error) {
    if (readOutcome(error) === "io") throw new LinkReadFailure(REDO_INTENT_PATH, error);
    limits.push({ kind: "broken_chain", path: REDO_INTENT_PATH, detail: `The origin's ${REDO_INTENT_PATH} could not be used (${errorText(error)}); a redo of its last delivered stage may be unfinished.` });
  }
  if (!problems.length && redo && stageIndex(boundaryStageId) >= stageIndex(redo.stageId))
    problems.push({ location: "linked run: boundaryStageId", value: `${boundaryStageId} (${pendingRedoText(redo)})`,
      acceptable: `a boundary before ${redo.stageId}, or this boundary once the redo of ${stageLabel(redo.stageId)} has been completed or rolled back` });
  if (problems.length) return { problems };

  const k = stageIndex(boundaryStageId) + 1;
  const own = prefix.slice(originInherited.length, k);
  const next = LIGHTWEIGHT_STAGES[k]?.id ?? null;
  const control = (await readOriginJson<ControlFile>(store, "control.json", limits, "control file")).value;
  const serviceSettings = await originServiceSettings(store, limits);

  // Calls: the stage of each (the cutoff is set after step 1, from the boundary stage's delivery).
  const callStage = new Map<string, { stageId: StageId | null; preparedAt: string | null }>();
  for (const name of await store.list("calls").catch(error => { if (readOutcome(error) === "io") throw new LinkReadFailure("calls", error); return [] as string[]; })) {
    if (!CALL_ID_PATTERN.test(name)) continue;
    const meta = (await readOriginJson<CallMeta>(store, `calls/${name}/meta.json`, limits, "call record")).value;
    callStage.set(name, { stageId: meta && isStageId(meta.stageId) ? meta.stageId : null, preparedAt: typeof meta?.preparedAt === "string" ? meta.preparedAt : null });
  }

  const files: PlannedFile[] = [];
  const historicalCalls = new Map<string, StageId>();
  const planned = new Set<string>();
  const add = (file: PlannedFile) => { if (planned.has(file.target)) return; planned.add(file.target); files.push(file); };
  const inherit = (originPath: string) => `${INHERITED_DIRECTORY}/${originPath}`;

  // 1. The origin's own stages up to the boundary.
  const editLines = await readEditRecords(store, limits);
  const inheritedStages: InheritedStage[] = [];
  for (const stageId of originInherited.slice(0, k)) {
    const earlier = originLink?.inheritedStages.find(stage => stage.stageId === stageId);
    if (earlier) inheritedStages.push({ ...earlier, status: HISTORICAL_JUDGEMENT });
    else limits.push({ kind: "broken_chain", path: INHERITANCE_RECORD_PATH, detail: `The origin inherited ${stageId}, but its inheritance record does not describe it.` });
  }
  for (const stageId of own) {
    const dir = stageDirectory(stageId);
    const presentations = `presentations/${dir.slice("stages/".length)}`;
    for (const file of await walk(store, dir, limits)) add({ originPath: file.path, target: inherit(file.path), kind: "stage", size: file.size });
    for (const file of await walk(store, presentations, limits)) add({ originPath: file.path, target: inherit(file.path), kind: "presentation", size: file.size });
    const historyNames = await store.list("history").catch(() => [] as string[]);
    for (const name of historyNames.filter(item => item.startsWith(`redo-${stageNumberText(stageId)}-${stageId}-`)))
      for (const file of await walk(store, `history/${name}`, limits)) add({ originPath: file.path, target: inherit(file.path), kind: "history", size: file.size });
    const { value: record } = await readOriginJson<DeliveryRecord>(store, deliveryPaths(stageId).delivery, limits, "delivery record");
    if (!record) {
      limits.push({ kind: "broken_chain", path: deliveryPaths(stageId).delivery, detail: `${stageLabel(stageId)} is a saved stage of the origin without a usable delivery record; its directory is exported as it is.` });
      inheritedStages.push(stageEntry(stageId, originId, null, dir, presentations));
      continue;
    }
    inheritedStages.push(stageEntry(stageId, originId, record, dir, presentations));
    for (const callId of record.stageCallIds ?? [...record.callIds, ...(record.toolRoundCallIds ?? [])])
      if (CALL_ID_PATTERN.test(callId)) historicalCalls.set(callId, stageId);
    // Verification: every listed file present, each file as its delivery or a registered edit recorded it, every call there.
    for (const listed of [record.bodyPath, record.researchNote.path, ...(record.issuesAndRevisions.path ? [record.issuesAndRevisions.path] : []), ...record.files])
      if (!planned.has(inherit(listed))) limits.push({ kind: "missing_file", path: listed, detail: `${stageLabel(stageId)}: its delivery record lists ${listed}, which is not on disk in the origin.` });
    for (const [file, delivered] of Object.entries(record.fileSha256 ?? {})) {
      const entry = files.find(item => item.originPath === file);
      if (entry) entry.expected = { sha256: delivered, against: `${deliveryPaths(stageId).delivery} fileSha256` };
      const edits = editLines.filter(line => line.path === file && typeof line.sha256 === "string");
      const latest = edits.at(-1);
      if (entry && latest && latest.sha256 !== delivered) entry.expected = { sha256: latest.sha256, against: `run/edits.jsonl (${latest.kind}, version ${latest.version ?? "baseline"})` };
      if (latest && (latest.kind === "edit" || latest.kind === "external_edit"))
        limits.push({ kind: "edited_after_delivery", path: file, detail: `${file} was changed after its delivery (${latest.kind === "edit" ? `saved by ${latest.editor}` : "found changed outside the application"}, version ${latest.version ?? "?"}, ${latest.at}); the current version is inherited and its earlier versions are in ${dir}/versions/.` });
    }
    for (const callId of [...new Set([...(record.stageCallIds ?? record.callIds)])])
      if (!callStage.has(callId)) limits.push({ kind: "broken_chain", path: `calls/${callId}`, detail: `${stageLabel(stageId)}: its delivery record names call ${callId}, which is not on disk in the origin.` });
    if (record.researchNote.versionPath && !await store.exists(record.researchNote.versionPath).catch(() => false))
      limits.push({ kind: "broken_chain", path: record.researchNote.versionPath, detail: `${stageLabel(stageId)}: the research-note version its delivery names is not on disk in the origin.` });
  }

  // The cutoff: the first call prepared for the stage after the boundary in its current pass. A call of the next stage that
  // a redo of the boundary stage superseded never left the engine, and the boundary stage was delivered again after it: it
  // belongs to no pass after the boundary and does not mark the cutoff (M10a review, batch 1). Nor does any call prepared
  // before the boundary stage's current delivery, whatever run/redo-history.jsonl says (M10a review, batch 2): only an
  // earlier pass can have prepared it, so the redo and the new delivery are never cut away.
  const supersededByBoundaryRedo = next ? await supersededByRedoOf(store, boundaryStageId) : new Set<string>();
  const boundaryDeliveredAt = inheritedStages.at(-1)?.deliveredAt ?? null;
  // A creation bound to its preview (M10a review, batch 2): the boundary stage delivered again since is refused.
  if (input.boundaryDeliveredAt !== undefined && (input.boundaryDeliveredAt ?? null) !== boundaryDeliveredAt)
    return { problems: [{ location: "linked run: boundaryDeliveredAt",
      value: `${shown(input.boundaryDeliveredAt)} (${stageLabel(boundaryStageId)} is now the delivery of ${boundaryDeliveredAt ?? "(time not recorded)"})`,
      acceptable: `the delivery time of ${stageLabel(boundaryStageId)} as the preview showed it: the stage was delivered again after the preview (a redo), so the preview does not show what would be inherited; preview again and confirm` }] };
  let cutoff: string | null = null;
  if (next) for (const [callId, call] of callStage)
    if (call.stageId === next && call.preparedAt && !supersededByBoundaryRedo.has(callId) && (boundaryDeliveredAt === null || call.preparedAt >= boundaryDeliveredAt)
      && (cutoff === null || call.preparedAt < cutoff)) cutoff = call.preparedAt;
  const beforeCutoff = (at: unknown) => cutoff === null || (typeof at === "string" && at <= cutoff);

  // 2. Calls of those stages, with the tool receipts of their operations.
  const ownSet = new Set<string>(own);
  const exportedCalls = [...callStage].filter(([, call]) => call.stageId !== null && ownSet.has(call.stageId)).map(([callId]) => callId);
  for (const callId of exportedCalls) for (const file of await walk(store, `calls/${callId}`, limits)) add({ originPath: file.path, target: inherit(file.path), kind: "call", size: file.size });
  for (const [callId, call] of callStage) if (call.stageId === null) limits.push({ kind: "not_exported", path: `calls/${callId}`, detail: `The record of call ${callId} could not be read, so its stage is unknown; it is not inherited.` });

  // 3. Registered files before the cutoff (their current bytes; the registration's sha256 is the check).
  const registry = await readOrigin(store, FILE_REGISTRY_PATH, null, "file registry");
  const registrations = new Map<string, { sha256: string; at: string; opId: string | null }>();
  /** The registry's lines up to the cutoff (registrations and marks), for the registered files a request offers. */
  const registryLines: FileRegistryLine[] = [];
  let registeredAfter = 0;
  for (const line of (registry?.toString("utf8") ?? "").split("\n")) {
    if (!line.trim()) continue;
    type Line = { event?: unknown; path?: unknown; sha256?: unknown; at?: unknown; operation?: { opId?: unknown } } | null;
    let value: Line;
    try { value = JSON.parse(line) as Line; } catch { continue; }
    if (value && beforeCutoff(value.at)) registryLines.push(value as unknown as FileRegistryLine);
    if (value?.event !== "registered" || typeof value.path !== "string") continue;
    if (!beforeCutoff(value.at)) { registeredAfter++; continue; }
    registrations.set(value.path, { sha256: String(value.sha256 ?? ""), at: String(value.at ?? ""), opId: typeof value.operation?.opId === "string" ? value.operation.opId : null });
  }
  for (const [relative, registration] of registrations) {
    let size: number;
    try { size = await store.fileSize(relative); }
    catch (error) {
      const outcome = readOutcome(error);
      if (outcome === "io") throw new LinkReadFailure(relative, error);
      limits.push({ kind: outcome === "missing" ? "missing_file" : "not_exported", path: relative, detail: `${relative} is registered in the origin (${registration.at}) but ${outcome === "missing" ? "is not on disk" : `was not read (${errorText(error)})`}; it is not inherited.` });
      continue;
    }
    add({ originPath: relative, target: inherit(relative), kind: "registered", size, ...(registration.sha256 ? { expected: { sha256: registration.sha256, against: `${FILE_REGISTRY_PATH} (registered ${registration.at})` } } : {}) });
  }
  const receiptOps = new Set([...registrations.values()].map(item => item.opId).filter((item): item is string => item !== null));
  for (const name of await store.list("tool-receipts").catch(() => [] as string[]))
    if (receiptOps.has(name) || exportedCalls.some(callId => name.startsWith(`${callId}-`)))
      for (const file of await walk(store, `tool-receipts/${name}`, limits)) add({ originPath: file.path, target: inherit(file.path), kind: "receipt", size: file.size });
  for (const name of await store.list("history/working").catch(() => [] as string[]))
    if (cutoff === null || name.split("-")[0] <= stamp(cutoff))
      for (const file of await walk(store, `history/working/${name}`, limits)) add({ originPath: file.path, target: inherit(file.path), kind: "history", size: file.size });

  // 4. Records cut at the boundary: the revision record by its index, the other append-only records by line time.
  const records: InheritanceRecord["records"] = [];
  const afterRecords: string[] = [];
  const indexBytes = await readOrigin(store, REVISION_INDEX_PATH, null);
  if (indexBytes) {
    const cut = cutLines(indexBytes, cutoff);
    add({ originPath: REVISION_INDEX_PATH, target: inherit(REVISION_INDEX_PATH), kind: "record", size: indexBytes.length, cutTo: cut.cutTo });
    records.push({ path: inherit(REVISION_INDEX_PATH), originPath: REVISION_INDEX_PATH, bytes: cut.cutTo, originBytes: indexBytes.length, cut: cut.cutTo < indexBytes.length });
    if (cut.linesAfter) afterRecords.push(`${REVISION_INDEX_PATH}: ${cut.linesAfter} line${cut.linesAfter === 1 ? "" : "s"} after the boundary`);
    const entries: RevisionIndexEntry[] = indexBytes.subarray(0, cut.cutTo).toString("utf8").split("\n").filter(Boolean).flatMap(line => { try { return [JSON.parse(line) as RevisionIndexEntry]; } catch { return []; } });
    const ends = new Map<string, { end: number; prefixSha256: string }>();
    for (const entry of entries) if (typeof entry.path === "string" && Number.isSafeInteger(entry.end)) ends.set(entry.path, { end: Math.max(entry.end, ends.get(entry.path)?.end ?? 0), prefixSha256: entry.prefixSha256 });
    for (const [file, { end, prefixSha256 }] of ends) {
      const bytes = await readOrigin(store, file, limits, "revision record file");
      if (!bytes) continue;
      const kept = Math.min(end, bytes.length);
      add({ originPath: file, target: inherit(file), kind: "record", size: bytes.length, cutTo: kept });
      records.push({ path: inherit(file), originPath: file, bytes: kept, originBytes: bytes.length, cut: kept < bytes.length });
      if (bytes.length < end || sha256(bytes.subarray(0, end)) !== prefixSha256)
        limits.push({ kind: "broken_chain", path: file, detail: `The revision record ${file} does not hold, up to byte ${end}, the bytes its index registered (it was changed outside the engine); it is exported as it is.` });
      if (bytes.length > kept) afterRecords.push(`${file}: ${bytes.length - kept} bytes after the boundary`);
    }
  }
  for (const record of LINE_RECORDS) {
    const bytes = await readOrigin(store, record, null);
    if (!bytes) continue;
    const cut = cutLines(bytes, cutoff);
    add({ originPath: record, target: inherit(record), kind: "record", size: bytes.length, cutTo: cut.cutTo });
    records.push({ path: inherit(record), originPath: record, bytes: cut.cutTo, originBytes: bytes.length, cut: cut.cutTo < bytes.length });
    if (cut.linesAfter) afterRecords.push(`${record}: ${cut.linesAfter} line${cut.linesAfter === 1 ? "" : "s"} after the boundary`);
  }

  // 5. Research-note versions of the inherited stages, the anchor, the user goal record and the identity.
  const versionNames = await store.list("run/versions").catch(() => [] as string[]);
  const editVersions = new Set(editLines.filter(line => beforeCutoff(line.at) && typeof line.versionPath === "string").map(line => line.versionPath as string));
  for (const name of versionNames) {
    const relative = `run/versions/${name}`;
    const numbered = /^research-note-(?:at-redo-)?(\d{2})-/.exec(name);
    const keep = relative === INITIAL_RESEARCH_NOTE_VERSION || editVersions.has(relative) || (numbered !== null && Number(numbered[1]) <= k)
      || (name.startsWith("anchor-research-note-before-") && stageIndex(ANCHOR_STAGE) < k);
    if (!keep) { afterRecords.push(`${relative}: not inherited (a version after the boundary)`); continue; }
    const kind = await store.pathKind(relative).catch(() => "other" as const);
    if (kind === "file") add({ originPath: relative, target: inherit(relative), kind: "version", size: await sizeOf(store, relative) });
  }
  let anchor: string | null = null;
  if (stageIndex(ANCHOR_STAGE) < k && await store.exists(ANCHOR_PATH).catch(() => false)) {
    add({ originPath: ANCHOR_PATH, target: inherit(ANCHOR_PATH), kind: "anchor", size: await sizeOf(store, ANCHOR_PATH) });
    anchor = inherit(ANCHOR_PATH);
  }
  let userGoal: string | null = null;
  if (await store.exists(USER_GOAL_PATH).catch(() => false)) { add({ originPath: USER_GOAL_PATH, target: inherit(USER_GOAL_PATH), kind: "goal", size: await sizeOf(store, USER_GOAL_PATH) }); userGoal = inherit(USER_GOAL_PATH); }
  const goalMeta = (await readOriginJson<UserGoalMeta>(store, USER_GOAL_META_PATH, limits, "user goal metadata")).value;
  if (await store.exists(USER_GOAL_META_PATH).catch(() => false)) add({ originPath: USER_GOAL_META_PATH, target: inherit(USER_GOAL_META_PATH), kind: "goal", size: await sizeOf(store, USER_GOAL_META_PATH) });
  add({ originPath: "task.json", target: inherit("task.json"), kind: "identity", size: await sizeOf(store, "task.json") });

  // 6. What the origin itself inherited: stages, calls and files at their paths; the rest under earlier/<origin>/.
  const inheritedTarget = (relative: string) => {
    const inner = relative.slice(INHERITED_DIRECTORY.length + 1);
    return PER_ID_DIRECTORIES.has(inner.split("/")[0]) ? relative : `${EARLIER_DIRECTORY}/${originId}/${inner}`;
  };
  let originLineage: LineageRecord | null = null;
  const oldEvidence = historicalEvidenceOf(originLink);
  if (oldEvidence.problem) limits.push({ kind: "not_exported", path: INHERITANCE_RECORD_PATH, detail: oldEvidence.problem });
  const retainedHistorical = oldEvidence.evidence?.runs.filter(run => run.stageId === null || inheritedStages.some(stage => stage.stageId === run.stageId)) ?? [];
  const retainedHistoricalFiles = new Map(retainedHistorical.flatMap(run => run.files.filter(file => file.available).map(file => [file.path, file] as const)));
  if (originLink) {
    const manifest = (await readOriginJson<{ files?: { path: string; sha256: string }[] }>(store, MANIFEST_PATH, limits, "inheritance manifest")).value;
    const expected = new Map((manifest?.files ?? []).map(item => [item.path, item.sha256]));
    originLineage = (await readOriginJson<LineageRecord>(store, LINEAGE_PATH, limits, "lineage record")).value;
    for (const file of await walk(store, INHERITED_DIRECTORY, limits)) {
      const inner = file.path.slice(INHERITED_DIRECTORY.length + 1);
      const top = inner.split("/")[0];
      if (top === "auditable-history" && !retainedHistoricalFiles.has(file.path)) continue;
      const target = inheritedTarget(file.path);
      if (planned.has(target)) { limits.push({ kind: "not_exported", path: file.path, detail: `${file.path} has the same path as a file of ${originId} itself; the file of ${originId} is inherited.` }); continue; }
      const sha = expected.get(file.path);
      const historical = retainedHistoricalFiles.get(file.path);
      const itemLimit = historical?.role === "source" ? HISTORICAL_EXECUTION_LIMITS.sourceBytes : historical?.role === "receipt" ? HISTORICAL_EXECUTION_LIMITS.receiptBytes : HISTORICAL_EXECUTION_LIMITS.recordBytes;
      add({ originPath: file.path, target, kind: PER_ID_DIRECTORIES.has(top) ? "inherited" : "earlier", size: file.size, ...(sha ? { expected: { sha256: sha, against: `${MANIFEST_PATH} of ${originId}` } } : {}),
        ...(historical ? { historicalEvidence: { limitBytes: itemLimit } } : {}) });
    }
  }

  // The same writer mapping also applies to original storage-only material references. Its pins
  // stay unchanged; the top-level source, lineage and consumption remain this actual LW origin.
  const inheritedTargets = new Map(files.map(file => [file.originPath, file.target]));
  if (originLink) for (const stage of inheritedStages.slice(0, Math.min(originInherited.length, k))) {
    const storageOrigin = validatedStoredOrigin(originLink, stage);
    if (!storageOrigin) continue;
    const mapped = (relative: string | null): string | null => {
      if (relative === null) return null;
      if (typeof relative !== "string" || !relative.startsWith(`${INHERITED_DIRECTORY}/`))
        throw new StorageIoError("read", INHERITANCE_RECORD_PATH, new Error("Historical material path is not recorded inside inherited/."));
      try { normalizeTaskPath(relative); }
      catch (error) { throw new StorageIoError("read", INHERITANCE_RECORD_PATH, error); }
      return inheritedTargets.get(relative) ?? inheritedTarget(relative);
    };
    if (!Array.isArray(stage.paths.files)) throw new StorageIoError("read", INHERITANCE_RECORD_PATH, new Error("Historical material file paths are not a usable stored record."));
    stage.storageOrigin = storageOrigin;
    stage.paths = { delivery: null, body: mapped(stage.paths.body), researchNote: mapped(stage.paths.researchNote), issuesAndRevisions: mapped(stage.paths.issuesAndRevisions),
      files: stage.paths.files.map(relative => mapped(relative)!), presentation: mapped(stage.paths.presentation) };
  }

  // 7. The registered files the linked run's requests offer (M10a review, batch 2; charter 5, 11): what the origin had itself
  // inherited so (a chain), then the origin's registrations in use at the cutoff, each exported file with the task that
  // registered it. Before, they were exported but no request of the linked run offered them.
  const registeredFiles: InheritedRegisteredFile[] = [];
  const plannedKind = new Map(files.map(file => [file.target, file.kind]));
  for (const file of inheritedRegisteredFilesOf(originLink)) {
    const target = inheritedTarget(file.path);
    const kind = plannedKind.get(target);
    if ((kind === "inherited" || kind === "earlier") && !registeredFiles.some(item => item.path === target)) registeredFiles.push({ ...file, path: target });
  }
  for (const file of foldFileRegistry(registryLines).filter(item => item.status === "in_use"))
    if (plannedKind.get(inherit(file.path)) === "registered") registeredFiles.push({ ...file, path: inherit(file.path), originPath: file.path, registeredInTask: originId });

  // Files that carry a recorded sha256 are checked now (the preview shows the result; creation checks every file again).
  for (const file of files.filter(item => item.expected && item.cutTo === undefined)) {
    if (file.historicalEvidence) continue; // Optional evidence is reconciled against actual copied bytes at creation.
    const bytes = await readOrigin(store, file.originPath, null);
    if (bytes && sha256(bytes) !== file.expected!.sha256) limits.push(shaLimit(file, sha256(bytes)));
  }

  // The origin's state, and what it holds after the boundary (listed only).
  const machine = state?.machine ?? null;
  if (options.busy) limits.push({ kind: "origin_state", path: null, detail: `An operation of ${originId} was running when it was read; files it writes after that are not inherited.` });
  if (machine?.kind === "technical_pause") limits.push({ kind: "origin_state", path: null, detail: `${originId} was in a technical pause (${machine.cause}) at ${state?.position.stageId ?? "its last stage"} when this linked run was created.` });
  if (machine?.kind === "executing") limits.push({ kind: "origin_state", path: null, detail: `${originId} was executing (${machine.activity}) at ${state?.position.stageId ?? "a stage"} when this linked run was created.` });
  const afterStages = prefix.slice(k);
  const callsAfter = [...callStage.values()].filter(call => call.stageId !== null && stageIndex(call.stageId) >= k).length;
  if (afterStages.length || callsAfter || registeredAfter || afterRecords.length)
    limits.push({ kind: "records_after_boundary", path: null, detail: `${originId} holds records after the boundary (${[afterStages.length ? `${afterStages.length} delivered stage${afterStages.length === 1 ? "" : "s"}` : "",
      callsAfter ? `${callsAfter} call${callsAfter === 1 ? "" : "s"}` : "", registeredAfter ? `${registeredAfter} registered file${registeredAfter === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ") || "record lines"}); they are listed in the inheritance record, not inherited.` });

  const prices = options.prices ?? NO_DECLARED_PRICES;
  // M12a part B2: the origin's account is the usage the engine's budget reads (budget.ts); a listing that fails here is a read failure.
  const origin = await ownConsumption(store, prices).catch(error => { throw new LinkReadFailure("calls", error); });
  const originInheritedFigures = originLink?.consumption.cumulative ?? null;
  // The linked runs already created from the origin hold part of its budget (M10a review, batch 1).
  const linkedRuns = await linkedRunCharges(options.taskRoots ?? options.tasksRoot ?? path.dirname(path.resolve(originRoot)), originId, prices);
  const originBudget = { costLimit: control?.costLimit ?? null, timeLimitMs: control?.timeLimitMs ?? null,
    writingReserveCost: control?.writingReserveCost ?? null, writingReserveTimeMs: control?.writingReserveTimeMs ?? null,
    // M12a review fix batch 2 (findings 9 and 12): the currency each cost value of the origin was given in (null: while none was declared).
    costCurrency: control?.costCurrency ?? null, writingReserveCostCurrency: control?.writingReserveCostCurrency ?? null };
  const consumption: LinkConsumption = {
    origin: { ...origin, taskId: originId, requestLimit: control?.requestLimit ?? null, roundCap: control?.roundCap ?? null, writingReserveRequests: control?.writingReserveRequests ?? null,
      ...originBudget },
    originInherited: originInheritedFigures, cumulative: addFigures(origin, originInheritedFigures), linkedRuns,
  };
  // M12a part B2 (decision D18): the cost and time budgets as the request budget below, with a note on how each default was derived.
  const cost = input.costLimit !== undefined ? { value: input.costLimit as number | null, note: null }
    : derivedBudget("cost", originBudget.costLimit, consumptionCost(origin), origin.unknown?.cost ?? [], knownSum(linkedRuns.map(run => run.costCharged ?? null)), linkedRuns, originId, prices.currency,
      { currencyMismatch: costCurrencyMismatch(originBudget.costCurrency, prices), readIn: originBudget.costCurrency ?? prices.firstCurrency ?? prices.currency, pricesUnreadable: prices.unreadable !== undefined });
  const time = input.timeLimitMs !== undefined ? { value: input.timeLimitMs as number | null, note: null }
    : derivedBudget("time", originBudget.timeLimitMs, consumptionElapsed(origin), origin.unknown?.time ?? [], knownSum(linkedRuns.map(run => run.timeChargedMs ?? null)), linkedRuns, originId, null);
  // Only the origin's own calls are charged here. Earlier inherited usage is a display account, never charged again.
  const originRequests = consumptionRequests(origin), heldRequests = knownSum(linkedRuns.map(run => run.charged));
  const requestUnknownNote = input.requestLimit === undefined && control?.requestLimit != null && (originRequests === null || heldRequests === null)
    ? `The default request budget is 0 because the origin's own requests or its linked runs' held requests are unknown (${consumptionRequestReasons(origin).join("; ") || "held request count unknown"}); this is a conservative remaining budget, not a recorded consumption of zero.` : null;
  const newRun: NewRunConfig = {
    modelId: input.modelId === undefined ? control?.modelId ?? null : (input.modelId as string | null),
    // Default: what the origin's hard request budget leaves after its own requests and what its linked runs hold (charter 11:
    // a linked run does not get round a budget the user set, and neither do several linked runs from the same task).
    requestLimit: input.requestLimit !== undefined ? input.requestLimit as number | null : control?.requestLimit == null ? null
      : originRequests === null || heldRequests === null ? 0 : Math.max(0, control.requestLimit - originRequests - heldRequests),
    roundCap: input.roundCap !== undefined ? input.roundCap as number : control?.roundCap ?? defaultControl(options.now).roundCap,
    writingReserveRequests: input.writingReserveRequests !== undefined ? input.writingReserveRequests as number | null : control?.writingReserveRequests ?? null,
    costLimit: cost.value, timeLimitMs: time.value,
    writingReserveCost: input.writingReserveCost !== undefined ? input.writingReserveCost as number | null : originBudget.writingReserveCost,
    // M12a review fix batch 2 (findings 9 and 12): a cost budget given or derived now is in the currency declared now (a derived one only when
    // the origin's is read in it, else 0); the origin's writing reserve of cost, when copied, keeps the currency it was given in.
    costCurrency: cost.value === null ? null : prices.currency,
    writingReserveCostCurrency: input.writingReserveCost !== undefined ? (input.writingReserveCost === null ? null : prices.currency)
      : originBudget.writingReserveCost === null ? null : originBudget.writingReserveCostCurrency,
    writingReserveTimeMs: input.writingReserveTimeMs !== undefined ? input.writingReserveTimeMs as number | null : originBudget.writingReserveTimeMs,
    budgetNotes: [requestUnknownNote, cost.note, time.note].filter((note): note is string => note !== null),
    stopAfterStageId: (input.stopAfterStageId ?? null) as StageId | null, auto: false,
    // M11a review (chunk 4; charter 8.1, 11): the run settings the origin keeps in service/ are the new run's defaults, as its
    // model, round cap and writing reserve are, and the preview names them: the reviewer model (the request may change it) and
    // the execution configuration (changed afterwards like any task's).
    reviewerModelId: input.reviewerModelId === undefined ? serviceSettings.reviewerModelId : input.reviewerModelId === null ? null : (input.reviewerModelId as string).trim(),
    execution: serviceSettings.execution,
  };
  const last = inheritedStages.at(-1);
  const gatheredHistorical = await collectHistoricalEvidence(store, { originTaskId: originId, deliveryCalls: historicalCalls, ownStages: new Set(own), registeredFiles, cutoff,
    reservedBytes: [...retainedHistoricalFiles.values()].reduce((sum, file) => sum + (file.bytes ?? 0), 0) });
  for (const file of gatheredHistorical.copies) add(file);
  const historicalExecutionEvidence: HistoricalExecutionEvidence = { schemaVersion: 1,
    runs: [...retainedHistorical, ...gatheredHistorical.evidence.runs], notes: [...(oldEvidence.evidence?.notes ?? []), ...gatheredHistorical.evidence.notes, ...(oldEvidence.problem ? [oldEvidence.problem] : [])] };
  return { plan: {
    origin: { taskId: originId, flowId: identity?.flowId ?? "(unreadable)", createdDefinitionVersion: identity?.createdDefinitionVersion ?? null, machine,
      position: state ? { stageId: state.position.stageId, delivered: [...state.position.delivered], inherited: [...originInherited] } : null, busy: options.busy === true, title: options.title ?? null },
    boundary: { stageId: boundaryStageId, stageNumber: k, label: stageLabel(boundaryStageId) },
    cutoff, inheritedStages, files, limits, records,
    afterBoundary: { stages: afterStages, calls: callsAfter, files: registeredAfter, records: afterRecords },
    consumption, newRun, researchNoteAtBoundary: last?.paths.researchNote ?? null, anchor, userGoal, originGoalMeta: goalMeta,
    userGoalAddition: typeof input.userGoalAddition === "string" && input.userGoalAddition.trim() ? input.userGoalAddition : null,
    originLineage, registeredFiles, bytes: files.reduce((sum, file) => sum + (file.cutTo ?? file.size), 0), historicalExecutionEvidence,
  } };
}

interface EditLine { path: string; kind: string; sha256: string; version: number | null; versionPath: string | null; editor: string | null; at: string }
async function readEditRecords(store: FileRunStore, limits: InheritanceLimit[]): Promise<EditLine[]> {
  const bytes = await readOrigin(store, "run/edits.jsonl", null);
  if (!bytes) return [];
  const lines: EditLine[] = [];
  let unreadable = 0;
  for (const line of bytes.toString("utf8").split("\n")) {
    if (!line.trim()) continue;
    try { lines.push(JSON.parse(line) as EditLine); } catch { unreadable++; }
  }
  if (unreadable) limits.push({ kind: "broken_chain", path: "run/edits.jsonl", detail: `${unreadable} line${unreadable === 1 ? "" : "s"} of the origin's run/edits.jsonl could not be read; the file is exported as it is.` });
  return lines;
}

function stageEntry(stageId: StageId, taskId: string, record: DeliveryRecord | null, dir: string, presentations: string): InheritedStage {
  const at = (relative: string | null | undefined) => (relative ? `${INHERITED_DIRECTORY}/${relative}` : null);
  return {
    stageId, stageNumber: stageIndex(stageId) + 1, label: stageLabel(stageId), deliveredInTask: taskId, deliveredAt: record?.deliveredAt ?? null, incomplete: record?.incomplete === true,
    definitionVersion: record?.definitionVersion ?? null, releaseFingerprint: record?.releaseFingerprint ?? null, model: record?.model?.id ?? null,
    author: record?.author ? (record.author.declared ? `${record.author.kind} (declared)` : record.author.kind) : null,
    paths: { delivery: at(record ? deliveryPaths(stageId).delivery : null), body: at(record?.bodyPath ?? `${dir}/body.md`), researchNote: at(record?.researchNote.path ?? null),
      issuesAndRevisions: at(record?.issuesAndRevisions.path ?? null), files: (record?.files ?? []).map(file => `${INHERITED_DIRECTORY}/${file}`), presentation: `${INHERITED_DIRECTORY}/${presentations}` },
    localNotes: (record?.localNotes ?? []).map(note => ({ kind: note.kind, text: note.text })), status: HISTORICAL_JUDGEMENT,
  };
}

function shaLimit(file: PlannedFile, actual: string): InheritanceLimit {
  return { kind: "sha_mismatch", path: file.originPath,
    detail: `${file.originPath} has sha256 ${actual.slice(0, 16)}…, not ${file.expected!.sha256.slice(0, 16)}… as ${file.expected!.against} recorded; it is exported as it is.` };
}

/** The preview the service answers (the plan without the file list; counts, sizes and limits instead). */
export function previewOf(plan: LinkPlan) {
  const byKind: Record<string, { files: number; bytes: number }> = {};
  for (const file of plan.files) { const entry = byKind[file.kind] ??= { files: 0, bytes: 0 }; entry.files++; entry.bytes += file.cutTo ?? file.size; }
  return {
    origin: plan.origin, boundary: plan.boundary,
    ...(plan.legacy ? { legacy: plan.legacy } : {}),
    // The delivery the preview shows: a creation that sends it back is refused if the stage was delivered again since (M10a review, batch 2).
    boundaryDeliveredAt: plan.inheritedStages.at(-1)?.deliveredAt ?? null,
    cutoff: plan.cutoff, inheritedStages: plan.inheritedStages, limits: plan.limits, records: plan.records,
    afterBoundary: plan.afterBoundary, consumption: plan.consumption, newRun: plan.newRun, researchNoteAtBoundary: plan.researchNoteAtBoundary, anchor: plan.anchor,
    userGoal: plan.userGoal, userGoalAddition: plan.userGoalAddition, files: plan.files.length, bytes: plan.bytes, byKind,
    historical: `Every judgement of the inherited stages (bodies, issues and revisions, research notes) is a ${HISTORICAL_JUDGEMENT}. They are not deliveries of the new run, and its models have not read them.`,
    afterCreation: "The linked run waits for you (linked run created), Auto off; nothing is sent. Its first request carries the inheritance list and the prefilled user goal record, and its model writes the first research note of the run.",
  };
}

// ---------------------------------------------------------------- the inheritance list (model-readable)

const plural = (count: number, word: string) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;
function tokens(figures: ConsumptionFigures): string {
  const requests = consumptionRequests(figures);
  return `${requests === null ? `requests sent unknown (${consumptionRequestReasons(figures).join("; ")})` : `${plural(requests, "request")} sent`} (${plural(figures.callRecords, figures.historicalUsageUnknown ? "saved call record" : "call record")}), ${figures.inputTokens === null ? "unknown" : figures.inputTokens.toLocaleString("en-US")} input and ${figures.outputTokens === null ? "unknown" : figures.outputTokens.toLocaleString("en-US")} output tokens${figures.historicalUsageUnknown ? " (historical usage unknown)" : " reported"}${figures.callsWithoutUsage === null ? ", the number of sent calls without reported usage is unknown" : figures.callsWithoutUsage ? `, ${plural(figures.callsWithoutUsage, "sent call")} without reported usage (unknown)` : ""}`;
}

/** inherited/INHERITANCE.md: mechanical facts and paths only (charter 11: no scientific summary is generated locally). */
export function inheritanceText(record: InheritanceRecord): string {
  const lines = [
    "# Inheritance list of this linked run",
    "",
    `Generated locally when this task (${record.taskId}) was created on ${record.createdAt}; it holds mechanical facts and paths only.`,
    "",
    `- Origin task: ${record.origin.taskId}. Boundary: after stage ${record.boundary.stageNumber}, ${record.boundary.label} (${record.boundary.stageId}).`,
    `- Stages 1-${record.boundary.stageNumber} are inherited: their files were exported, byte for byte, into ${INHERITED_DIRECTORY}/, which is read-only in this task. They are not deliveries of this run, the stages were not done again, and the models of this run have not read them.`,
    `- Every judgement of the inherited stages (stage bodies, issues and revisions, research notes, and the origin's revision record) is a ${HISTORICAL_JUDGEMENT}.`,
    `- This run starts at stage ${record.boundary.stageNumber + 1 <= LIGHTWEIGHT_STAGES.length ? `${record.boundary.stageNumber + 1}, ${LIGHTWEIGHT_STAGES[record.boundary.stageNumber].label} (${LIGHTWEIGHT_STAGES[record.boundary.stageNumber].id})` : "(none: every stage is inherited)"}. Its research note (${RESEARCH_NOTE_PATH}) starts empty.`,
    `- Research note in effect at the boundary: ${record.researchNoteAtBoundary ?? "none recorded"}.`,
    ...(record.anchor ? [`- Anchor research note of the origin (Research Contract is inherited): ${record.anchor}; it is also this run's ${ANCHOR_PATH}.`] : []),
    `- User goal record of the origin: ${record.userGoal ?? "not found"}; this run's ${USER_GOAL_PATH} starts as a copy of it.`,
    `- Origin revision record up to the boundary: ${record.records.filter(item => item.originPath.startsWith("run/revision-record")).map(item => `${item.path} (${plural(item.bytes, "byte")})`).join(", ") || "none"}.`,
    ...(record.origin.position?.inherited.length ? [`- What ${record.origin.taskId} had itself inherited (its inheritance list and its origin's records) is kept in ${EARLIER_DIRECTORY}/${record.origin.taskId}/; its inherited stages are listed below with the task that delivered them.`] : []),
    ...(record.historicalExecutionEvidence ? [`- Optional historical execution evidence: ${record.historicalExecutionEvidence.runs.length} original execution identities; catalogue in ${INHERITANCE_RECORD_PATH} historicalExecutionEvidence, copies under ${HISTORICAL_EXECUTION_DIRECTORY}/. They are not executions of this task; missing evidence and export limits remain explicit. Raw registered outputs keep their inherited paths and provenance; no current code or environment was substituted.`] : []),
    "",
    "## Inherited stages",
    "",
  ];
  for (const stage of record.inheritedStages) {
    const storedOrigin = validatedStoredOrigin(record, stage);
    lines.push(`### ${String(stage.stageNumber).padStart(2, "0")} ${stage.label} (${stage.stageId})`, "",
      `- ${storedOrigin ? "Saved historically" : "Delivered"} in ${stage.deliveredInTask}${stage.deliveredAt ? ` at ${stage.deliveredAt}` : ""}${stage.incomplete ? ", registered there as an incomplete delivery" : ""}${stage.model ? `; model ${stage.model}` : ""}${stage.definitionVersion ? `; flow definition ${stage.definitionVersion}` : ""}.`,
      ...(storedOrigin ? [`- Storage origin pins: ${storedOrigin.rootKey}/${storedOrigin.sessionId}@r${storedOrigin.revision}; wire SHA256 ${storedOrigin.wireSha256}; not an execution or acceptance identity.`] : []),
      `- Status here: ${HISTORICAL_JUDGEMENT}.`,
      `- Body: ${stage.paths.body ?? "not recorded"}. Research note: ${stage.paths.researchNote ?? "not recorded"}. Issues and revisions: ${stage.paths.issuesAndRevisions ?? "not given separately"}.`,
      ...(stage.paths.files.length ? [`- Files: ${stage.paths.files.join(", ")}.`] : []),
      ...(stage.localNotes.length ? [`- ${storedOrigin ? "Historical storage notes (verbatim; referenced paths may belong to an earlier generation)" : "Local notes of its delivery record"}: ${stage.localNotes.map(note => `${note.kind}: ${note.text}`).join(" | ")}`] : []), "");
  }
  // M10a review, batch 2: the registered files (the user's uploads, what the tools retrieved, extracted or wrote) by path.
  const registered = record.registeredFiles ?? [];
  lines.push("## Registered files inherited", "",
    `Files registered in ${record.origin.taskId} before the boundary${record.origin.position?.inherited.length ? " (and those it had itself inherited)" : ""}, exported into ${INHERITED_DIRECTORY}/ (read-only). This run's requests offer them as the origin's did: the task's source files in full where a stage's materials name them, every file by path otherwise.`, "");
  if (registered.length) for (const file of registered)
    lines.push(`- ${file.path}: ${file.origin} ${JSON.stringify(file.originalName)}, registered in ${file.registeredInTask} at ${file.addedAt}${file.requestedBy === "user" ? " (requested by the user)" : " (requested by the model)"}.`);
  else lines.push("- None.");
  if (record.legacy) lines.push("", "## Historical storage source", "", `- Root ${record.legacy.rootKey}; ${record.legacy.sessionId}@r${record.legacy.revision}; wire SHA256 ${record.legacy.wireSha256}.`,
    ...(Object.hasOwn(record.legacy, "recordedTotalRequests") ? [`- Historical stored totalRequests reservation/counter (not proof of requests sent): ${JSON.stringify(record.legacy.recordedTotalRequests)}.`] : []),
    "- Old prompts are listed by path only; their contents are not inherited.", ...record.legacy.promptPaths.map(item => `- ${item}`),
    "- Externalized fields are registered as rewriteContent in the manifest; reconstruct their stored content before checking its canonical SHA256.",
    "- An inherited manuscript is a historical draft awaiting revision, never this run's current manuscript.");
  lines.push("", "## Limits found when the files were exported", "");
  if (record.limits.length) for (const limit of record.limits) lines.push(`- ${limit.kind}${limit.path ? ` (${limit.path})` : ""}: ${limit.detail}`);
  else lines.push("- None.");
  lines.push("", "## Records of the origin after the boundary (listed, not inherited)", "");
  const after = record.afterBoundary;
  lines.push(`- Stages delivered there after the boundary: ${after.stages.length ? after.stages.join(", ") : "none"}. Calls after the boundary: ${after.calls}. Files registered after the boundary: ${after.files}.`,
    ...after.records.map(item => `- ${item}`), "", "## Consumption before this run", "",
    `- ${record.origin.taskId}: ${tokens(record.consumption.origin)}; its hard request budget: ${record.consumption.origin.requestLimit ?? "not set"}.`,
    ...(record.consumption.originInherited ? [`- Inherited by ${record.origin.taskId} from earlier tasks: ${tokens(record.consumption.originInherited)}.`] : []),
    `- Cumulative before this run: ${tokens(record.consumption.cumulative)}. This run keeps its own account (calls, supplementary rounds and budget start here).`,
    "", `The files are listed in ${MANIFEST_PATH} with their sha256; ${INHERITANCE_RECORD_PATH} holds this list as data and ${LINEAGE_PATH} the chain of linked runs.`, "");
  return lines.join("\n");
}

/** The first entry of this run's revision record: the locally generated linked-run creation record (mechanical facts only). */
export function creationRecordText(record: InheritanceRecord): string {
  return [
    "## Linked-run creation record (generated locally; mechanical facts only)",
    "",
    `- Created ${record.createdAt} from task ${record.origin.taskId}, after stage ${record.boundary.stageNumber} ${record.boundary.label} (${record.boundary.stageId}).`,
    `- Stages 1-${record.boundary.stageNumber} are inherited into ${INHERITED_DIRECTORY}/ (read-only): not delivered in this run; their judgements are ${HISTORICAL_JUDGEMENT}.`,
    `- Inheritance list: ${INHERITANCE_LIST_PATH} (${plural(record.files, "file")}, ${plural(record.bytes, "byte")} exported; ${plural(record.limits.length, "limit")} recorded there).`,
    `- The origin's revision record up to the boundary is kept in ${INHERITED_DIRECTORY}/run/; this record starts here.`,
    `- This run's account starts here; before it: ${tokens(record.consumption.cumulative)}.`,
    "",
  ].join("\n");
}

// ---------------------------------------------------------------- creation

export interface LinkCreateOptions {
  /** M14b explicit second-source port: a storage plan and bytes, without a fabricated FileRunStore. */
  sourcePlan?: { plan: LinkPlan; readBytes(relative: string): Promise<Buffer> };
  tasksRoot: string;
  /** Lookup/accounting only; the child is always created in tasksRoot. */
  relatedTaskRoots?: readonly string[];
  build?: BuildIdentity;
  store?: StoreOptions;
  clock?: () => Date;
  busy?: boolean;
  title?: string | null;
  /** Service records written with the task (service/ only), as for createTask. */
  extraFiles?: readonly { path: string; content: string | Uint8Array }[];
  /** Test seam: before each numbered step (1-10) of the creation. */
  beforeStep?: (step: number) => void | Promise<void>;
  /** Test seam: the store the origin is read through (it is never written). */
  originStore?: FileRunStore;
  /** M12a part B2 (decision D18): the model prices declared now (the service passes model-prices.json); default none. */
  prices?: ModelPricesReading;
  taskId?: string;
}

export interface LinkIntent {
  schemaVersion: 1; linkId: string; status: "pending" | "completed"; taskId: string; originTaskId: string; boundaryStageId: StageId; requestedAt: string; completedAt?: string;
}

/** Removes a staging directory; the store hook runs first, so a simulated crash leaves it for recovery. */
async function removeStaging(staging: string, options: StoreOptions | undefined): Promise<void> {
  await options?.beforeWrite?.(path.basename(staging), "write");
  await fs.rm(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
}

async function renameDirectory(from: string, to: string): Promise<void> {
  const delays = [10, 20, 40, 80, 160, 320, 320];
  for (let attempt = 0; ; attempt++) {
    try { await fs.lstat(to); throw Object.assign(new Error(`${path.basename(to)} already exists; nothing is overwritten.`), { code: "EEXIST" }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    try { await fs.rename(from, to); return; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(code) || attempt >= delays.length) throw error;
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    }
  }
}

/**
 * Creates the linked run (steps 1-10 in the module comment). Returns the new task id, or the problems of the input;
 * a real read failure of the origin throws LinkReadFailure and a write failure a StorageIoError, and in both cases the
 * staging directory is removed, so nothing is created.
 */
export async function createLinkedRun(originRoot: string, input: LinkSettingsInput, options: LinkCreateOptions): Promise<{ problems: LinkInputProblem[] } | { taskId: string; record: InheritanceRecord }> {
  const now = (options.clock?.() ?? new Date()).toISOString();
  const origin = options.sourcePlan ?? options.originStore ?? new FileRunStore(originRoot);
  const planned = options.sourcePlan ? { plan: options.sourcePlan.plan } : await planLinkedRun(originRoot, input, { now, busy: options.busy, title: options.title, originStore: options.originStore, tasksRoot: options.tasksRoot, taskRoots: options.relatedTaskRoots, prices: options.prices });
  if ("problems" in planned) return planned;
  const { plan } = planned;
  // M12a review fix batch 10 (recheck of findings 9 and 12): a cost value given or derived now is saved with the currency the declared
  // prices name (plan.newRun.costCurrency, writingReserveCostCurrency). A price file that exists and cannot be read fails the creation as
  // a storage error before anything is staged (budget.ts currencyForSaving, as run-config and exit adjust_budget do), never a currency
  // guessed: null would be read as "given before any currency was declared". A writing reserve of cost copied from the origin keeps its own.
  // Review fix batch 11: an origin with a cost budget always gives a derived one (0 at least), so until the file can be read again only a
  // request with an explicit costLimit: null (through the API) is created; the preview's note says so (derivedBudget). The page sends no
  // budget values (LightweightLinkedRun.tsx), so it cannot create a linked run from such an origin meanwhile.
  if (plan.newRun.costLimit !== null || (input.writingReserveCost !== undefined && input.writingReserveCost !== null)) currencyForSaving(options.prices ?? NO_DECLARED_PRICES);
  const taskId = options.taskId ?? `lw-${randomUUID()}`;
  if (!TASK_ID_PATTERN.test(taskId)) throw new Error("A lightweight task id must be lw-<uuid>.");
  const parent = path.resolve(options.tasksRoot);
  const root = path.join(parent, taskId);
  const staging = path.join(parent, `.${taskId}.linking-${randomUUID()}`);
  const store = new FileRunStore(staging, options.store);
  const build = options.build ?? currentBuildIdentity();
  const step = async (n: number) => { await options.beforeStep?.(n); };
  let record: InheritanceRecord;
  try {
    await fs.mkdir(staging);
    record = await store.withLock(async () => {
      // 1. The intent.
      await step(1);
      const intent: LinkIntent = { schemaVersion: 1, linkId: randomUUID(), status: "pending", taskId, originTaskId: plan.origin.taskId, boundaryStageId: plan.boundary.stageId, requestedAt: now };
      await store.writeJson(LINK_INTENT_PATH, intent);
      // 2. The inherited files, byte for byte (records cut at the boundary), into the staging directory of inherited/.
      await step(2);
      const inheritedStaging = `${INHERITED_DIRECTORY}.staging-${randomUUID()}`;
      const limits = plan.legacy ? [...plan.limits] : plan.limits.filter(limit => limit.kind !== "sha_mismatch");
      const manifest: { path: string; originPath: string; bytes: number; sha256: string; kind: FileKind; cutAt?: number; verification: "ok" | "sha_mismatch" | "not_recorded"; against?: string; rewriteContent?: PlannedFile["rewriteContent"] }[] = [];
      let historicalBytes = 0;
      for (const file of plan.files) {
        let bytes: Buffer | null;
        try {
          if (file.historicalEvidence && !options.sourcePlan && await (origin as FileRunStore).fileSize(file.originPath) > file.historicalEvidence.limitBytes) {
            limits.push({ kind: "not_exported", path: file.originPath, detail: "Optional historical evidence exceeds its whole-file export presentation allowance; no bytes were truncated or substituted." });
            continue;
          }
          bytes = await readOrigin(origin, file.originPath, limits);
        } catch (error) {
          if (!file.historicalEvidence) throw error;
          limits.push({ kind: "not_exported", path: file.originPath, detail: "Optional historical evidence could not be read at creation; no bytes or environment settings were reconstructed." });
          continue;
        }
        if (!bytes) continue;
        if (file.historicalEvidence && (bytes.length > file.historicalEvidence.limitBytes || historicalBytes + bytes.length > HISTORICAL_EXECUTION_LIMITS.totalBytes)) {
          limits.push({ kind: "not_exported", path: file.originPath, detail: "Optional historical evidence exceeds its whole-file or aggregate export presentation allowance; original bytes were not truncated." });
          continue;
        }
        if (file.historicalEvidence) historicalBytes += bytes.length;
        const kept = file.cutTo !== undefined ? bytes.subarray(0, Math.min(file.cutTo, bytes.length)) : bytes;
        const digest = sha256(kept);
        let verification: "ok" | "sha_mismatch" | "not_recorded" = "not_recorded";
        if (file.expected && file.cutTo === undefined) {
          verification = digest === file.expected.sha256 ? "ok" : "sha_mismatch";
          if (verification === "sha_mismatch") limits.push(shaLimit(file, digest));
        }
        await store.writeText(`${inheritedStaging}/${file.target.slice(INHERITED_DIRECTORY.length + 1)}`, kept);
        manifest.push({ path: file.target, originPath: file.originPath, bytes: kept.length, sha256: digest, kind: file.kind, ...(file.cutTo !== undefined ? { cutAt: kept.length } : {}),
          verification, ...(file.expected ? { against: file.expected.against } : {}), ...(file.rewriteContent ? { rewriteContent: file.rewriteContent } : {}) });
      }
      // 3. The inheritance list, record, lineage and manifest.
      await step(3);
      const written = new Set(manifest.map(item => item.path));
      const inheritanceRecord: InheritanceRecord = {
        schemaVersion: 1, kind: "autophysicist-lightweight-inheritance", taskId, createdAt: now,
        origin: { taskId: plan.origin.taskId, flowId: plan.origin.flowId, createdDefinitionVersion: plan.origin.createdDefinitionVersion, machine: plan.origin.machine, position: plan.origin.position, busy: plan.origin.busy },
        boundary: plan.boundary, inheritedStages: plan.inheritedStages, researchNoteAtBoundary: plan.researchNoteAtBoundary, anchor: plan.anchor, userGoal: plan.userGoal,
        records: plan.records, afterBoundary: plan.afterBoundary, cutoff: plan.cutoff, limits, consumption: plan.consumption, newRun: plan.newRun,
        registeredFiles: plan.registeredFiles.filter(file => written.has(file.path)),
        files: manifest.length, bytes: manifest.reduce((sum, item) => sum + item.bytes, 0),
        ...(plan.legacy ? { legacy: plan.legacy } : {}),
        ...(plan.historicalExecutionEvidence ? { historicalExecutionEvidence: reconcileHistoricalEvidence(plan.historicalExecutionEvidence, manifest) } : {}),
      };
      const lineage: LineageRecord = { schemaVersion: 1, links: [...(plan.originLineage?.links ?? []),
        { taskId, originTaskId: plan.origin.taskId, boundaryStageId: plan.boundary.stageId, createdAt: now }], ...(plan.legacy ? { legacyAncestors: plan.legacy.lineage } : {}) };
      const inner = (relative: string) => `${inheritedStaging}/${relative.slice(INHERITED_DIRECTORY.length + 1)}`;
      await store.writeJson(inner(MANIFEST_PATH), { schemaVersion: 1, taskId, originTaskId: plan.origin.taskId, files: manifest });
      await store.writeJson(inner(LINEAGE_PATH), lineage);
      await store.writeJson(inner(INHERITANCE_RECORD_PATH), inheritanceRecord);
      await store.writeText(inner(INHERITANCE_LIST_PATH), inheritanceText(inheritanceRecord));
      // 4. inherited/ appears by one rename; it is read-only from here on.
      await step(4);
      await store.publishInherited(inheritedStaging);
      // 5. The task files: identity, controls (Auto off), the prefilled user goal record, an empty research note, rounds, the anchor when due.
      await step(5);
      const identity = { ...newTaskIdentity(taskId, build, now), linkedFrom: { taskId: plan.origin.taskId, boundaryStageId: plan.boundary.stageId } };
      await store.writeJson("task.json", identity);
      const control: ControlFile = { ...defaultControl(now, plan.newRun.roundCap), modelId: plan.newRun.modelId, requestLimit: plan.newRun.requestLimit,
        writingReserveRequests: plan.newRun.writingReserveRequests, stopAfterStageId: plan.newRun.stopAfterStageId, auto: false,
        // M12a part B2 (decision D18): the cost and time budgets and their writing reserves the plan (and the preview) give.
        costLimit: plan.newRun.costLimit ?? null, timeLimitMs: plan.newRun.timeLimitMs ?? null, writingReserveCost: plan.newRun.writingReserveCost ?? null,
        writingReserveTimeMs: plan.newRun.writingReserveTimeMs ?? null,
        // M12a review fix batch 2: the currency of each cost value (a plan recorded before these fields: null, read in the first currency declared).
        costCurrency: plan.newRun.costLimit == null ? null : plan.newRun.costCurrency ?? null,
        writingReserveCostCurrency: plan.newRun.writingReserveCost == null ? null : plan.newRun.writingReserveCostCurrency ?? null };
      await store.writeJson("control.json", control);
      // M11a review (chunk 4): the new run's reviewer model and execution configuration, as the plan (and the preview) give them.
      if (plan.newRun.reviewerModelId) await writeReviewerModel(store, plan.newRun.reviewerModelId, now);
      if (plan.newRun.execution) await store.writeJson(EXECUTION_CONFIG_PATH, { schemaVersion: 1, ...plan.newRun.execution, savedAt: now } satisfies ExecutionConfig);
      for (const file of options.extraFiles ?? []) {
        if (!/^service\//.test(file.path)) throw new Error("Extra files of a linked run go under service/.");
        await store.writeText(file.path, file.content);
      }
      const goalBytes = plan.userGoal ? await origin.readBytes(plan.userGoal.slice(INHERITED_DIRECTORY.length + 1)).catch(() => null) : null;
      const prefilled = goalBytes ? goalBytes.toString("utf8") : userGoalRecord({}, now).text;
      const carried = `${prefilled.replace(/\n*$/, "\n")}\n## Linked run (recorded locally, ${now})\n\nThis record was prefilled from task ${plan.origin.taskId} when this linked run was created after stage ${plan.boundary.stageNumber} ${plan.boundary.label} (${plan.boundary.stageId}); ${plan.legacy ? "the original instructions above are historical records, awaiting the user's review for this run" : "the entries above were made in that task and are the user's instruction for this run as well"}.\n`;
      await store.writeText(USER_GOAL_PATH, plan.userGoalAddition ? `${carried}${userGoalAddition(plan.userGoalAddition, now)}` : carried);
      const meta: UserGoalMeta = plan.originGoalMeta ? { ...plan.originGoalMeta, createdAt: now } : userGoalRecord({}, now).meta;
      await store.writeJson(USER_GOAL_META_PATH, meta);
      await store.writeText(INITIAL_RESEARCH_NOTE_VERSION, "");
      await store.writeText(RESEARCH_NOTE_PATH, "");
      await store.writeJson(ROUNDS_PATH, emptyRounds());
      if (plan.anchor && !meta.researchQuestionGiven) await store.writeText(ANCHOR_PATH, await store.readBytes(plan.anchor));
      // 6. The revision record's first entry: the linked-run creation record, generated locally.
      await step(6);
      const log = new RunLog(store, () => now);
      await appendRevisionEntry(store, log, { key: "linked-run-created", stageId: null, text: creationRecordText(inheritanceRecord), now });
      // 7. The registry part and an activity line.
      await step(7);
      const inherited = plan.inheritedStages.map(stage => stage.stageId);
      const next = LIGHTWEIGHT_STAGES[inherited.length]?.id ?? null;
      await writeRegistry(store, [], next);
      await log.activity({ kind: "linked_run", stageId: next, detail: `Linked run created from ${plan.origin.taskId} after ${plan.boundary.stageId}: ${manifest.length} files inherited into ${INHERITED_DIRECTORY}/, ${limits.length} limit${limits.length === 1 ? "" : "s"} recorded; nothing was sent.` });
      // 8. The run waits for the user with Auto off.
      await step(8);
      await store.writeState({ ...initialRunState(now, inherited), updatedAt: now });
      // 9. The intent is completed.
      await step(9);
      await store.writeJson(LINK_INTENT_PATH, { ...intent, status: "completed", completedAt: now } satisfies LinkIntent);
      return inheritanceRecord;
    });
    // 10. The task appears under its name.
    await step(10);
    await renameDirectory(staging, root);
  } catch (error) {
    await removeStaging(staging, options.store).catch(() => undefined);
    throw error;
  }
  return { taskId, record };
}

/**
 * After a restart: a staging directory of a linked run whose intent is completed becomes its task (the rename was the only
 * step left); every other staging directory of a linked run is removed (rolled back: nothing of it was a task yet). Plain
 * task creation staging directories (.creating-) are left as before.
 */
export async function recoverLinkStaging(tasksRoot: string, storeOptions?: StoreOptions): Promise<{ completed: string[]; rolledBack: string[]; left: { name: string; error: string }[] }> {
  const outcome = { completed: [] as string[], rolledBack: [] as string[], left: [] as { name: string; error: string }[] };
  let names: string[];
  try { names = await fs.readdir(tasksRoot); } catch { return outcome; }
  for (const name of names) {
    const match = LINK_STAGING_PATTERN.exec(name);
    if (!match) continue;
    const staging = path.join(tasksRoot, name);
    const intent = await fs.readFile(path.join(staging, ...LINK_INTENT_PATH.split("/")), "utf8").then(text => JSON.parse(text) as LinkIntent).catch(() => null);
    if (intent?.status === "completed" && intent.taskId === match[1]) {
      try { await renameDirectory(staging, path.join(tasksRoot, match[1])); outcome.completed.push(match[1]); continue; }
      catch { /* a task of that name exists, or the rename fails: rolled back below */ }
    }
    // A directory that cannot be removed now (a scanner or a backup holding one of its files) is left for the next start
    // and named in the outcome (M10a review, batch 2): its name is not a task name, so nothing lists or opens it meanwhile,
    // and one such directory never keeps the service from starting.
    try { await removeStaging(staging, storeOptions); outcome.rolledBack.push(name); }
    catch (error) { outcome.left.push({ name, error: errorText(error) }); }
  }
  return outcome;
}

/** The origin task a linked run was created from, from its identity (task.json linkedFrom), or null. */
export async function linkedFromOf(store: FileRunStore): Promise<{ taskId: string; boundaryStageId: StageId } | null> {
  const identity = await store.readOptionalJson<TaskIdentity & { linkedFrom?: { taskId?: unknown; boundaryStageId?: unknown } }>("task.json").catch(() => null);
  const from = identity?.linkedFrom;
  return from && typeof from.taskId === "string" && isStageId(from.boundaryStageId) ? { taskId: from.taskId, boundaryStageId: from.boundaryStageId } : null;
}
