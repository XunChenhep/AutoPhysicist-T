// Task records of the service layer (implementation plan M5 item 1; file-handoff.md section 21): task
// creation with the author snapshot, metadata (title, archived), versioned author snapshots, the
// execution configuration, the user file registry, user tool requests, and every read the routes
// serve. Reads are pure: they never recover, compile, retrieve or write (charter 9.3), so any number of
// page polls leaves the task directory byte for byte unchanged and sends nothing.
//
// Service-owned records live under service/ in the task directory, next to the engine's own files;
// uploads under uploads/ with their registration in run/files.jsonl. None of them is a model field or
// a condition for advancing.
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, promises as fs, realpath as realpathCallback } from "node:fs";
import path from "node:path";
import { BUILTIN_AUTHOR_EXAMPLE } from "../authorDefaults.js";
import {
  BUDGET_ITEMS, budgetStatus, callCost, callElapsedMs, NO_DECLARED_PRICES, readUsage, remainingOf, type BudgetItem, type BudgetItemStatus, type BudgetStatus, type ModelPricesReading,
} from "../budget.js";
import { callPaths, CallRecords, validateCallMeta } from "../calls.js";
import { readControl, taskRuntime } from "../control.js";
import { editsView } from "../edits.js";
import { consumptionOf, linkBoundaries, linkedFromOf } from "../linkedRun.js";
import { HISTORICAL_JUDGEMENT, inheritedDeliveryPath, inheritedPath, inheritedPresentationDirectory, readLinkedRun, type InheritanceRecord } from "../linkedRunRecords.js";
import {
  FINAL_REPORT_STAGE, finalReportDeliveryOf, LOCAL_CONCLUSIONS_INDEX, readLocalConclusionIndex, sameFinalReportDelivery, type LocalConclusionLine,
} from "../localConclusionIndex.js";
import { redoAvailability, REDO_INTENT_PATH, type RedoIntent } from "../redo.js";
import { pendingRedo, readRedoHistory, REDO_HISTORY_PATH, supersededCalls } from "../redoHistory.js";
import { rejectOperation, type OperationRejection } from "../checkRegistry.js";
import { deliveryPaths, type DeliveryRecord } from "../commit.js";
import { LightweightEngine, type EngineView } from "../engine.js";
import { ACTIVITY_PATH, EVENTS_PATH, readRunRecords, readRunRecordsFrom, RunLog } from "../events.js";
import { checkTaskIdentity, LIGHTWEIGHT_FLOW_ID, type TaskIdentity } from "../identity.js";
import { readManuscriptPdfStatus, readPdfStatus, type MissingCharacter, type PdfKind, type PdfStageStatus } from "../render/queue.js";
import { ANCHOR_PATH, currentManuscriptOf, isManuscriptStage, registeredManuscript, RESEARCH_NOTE_PATH, USER_GOAL_PATH, type CurrentManuscript, type UserGoalInput } from "../researchRecords.js";
import { REVISION_RECORD_PATH } from "../revisionRecord.js";
import { CALL_ID_PATTERN } from "../state.js";
import { readStageActiveTiming } from "../stageTiming.js";
import { isStageId, LIGHTWEIGHT_STAGES, stageIndex, stageLabel, type StageId } from "../stages.js";
import { FileRunStore, normalizeTaskPath, type StoreOptions } from "../store.js";
import { isEngineInternalPath } from "../toolRequests.js";
import type { CallMeta, OperationOrigin } from "../types.js";
import {
  FILE_ID_PATTERN, FILE_REGISTRY_PATH, newFileId, readFileRegistry, registrationLine, uploadFileName, type RegisteredFile,
} from "../userFiles.js";
import { appendRegistryLines } from "../provenance.js";
import {
  DEFAULT_PROGRAM_OUTPUT_BYTES, DEFAULT_PROGRAM_TIMEOUT_MS, defaultExecutionConfig, EXECUTION_CONFIG_PATH, PROGRAM_OUTPUT_RANGE, PROGRAM_TIMEOUT_RANGE, WORKING_DIRECTORY,
  type ExecutionConfig,
} from "../executionConfig.js";
import { readReviewerModel, RUN_CONFIG_PATH, writeReviewerModel, type ServiceRunConfig } from "../reviewer.js";
import { EXEC_ID_PATTERN, EXECUTIONS_DIRECTORY, executionPaths, type ProgramRunRecord } from "../executionRecords.js";
import { RUNTIME_DEFAULTS } from "../runtimeDefaults.js";
import type { ExecutionRecord } from "../tools/python.js";
import type { ServiceErrorRecord } from "./errors.js";
import type { ChannelLimits } from "./handoff.js";
import { assertPlainTaskRoot, isTaskId, TaskLocationConflict, TaskNotFound } from "./paths.js";

/**
 * M13a part A (design R6; decisions D2-D5): researchState.currentManuscript of the task view, the data of UI-07 (the page in part E). When
 * there is none, or it cannot be determined, the fields that describe it are null and note says why: "none yet", "inherited manuscript of
 * <origin task> is not the current manuscript" (charter 11), "cannot be determined: <path> could not be read (…)" (decision D4). files:
 * each file of the manuscript with its version (1 as delivered, one more for each change; null for a file found missing), whether it was
 * changed after its delivery (changedByUser: a saved edit, or a change found outside the application and registered) and by whom, when
 * (the change, else the delivery), and whether its block was terminated (null for a stage body; decision D5). incomplete: the delivery
 * that registered it is recorded as incomplete. note, when it is determined: null, or that run/edits.jsonl could not be read.
 */
export interface CurrentManuscriptView {
  stageId: StageId | null; stageLabel: string | null; deliveredAt: string | null; registeredAs: "manuscript_files" | "stage_body" | null;
  files: { path: string; version: number | null; changedByUser: boolean; changedBy: "user" | "test-driver" | "external" | null; at: string; terminated: boolean | null }[];
  incomplete: boolean; note: string | null;
}

/**
 * M13a B3 (design R9-R11; decisions D10-D12; UI-07's data, the page in part E): the manuscript PDF of a manuscript stage whose delivery
 * registered a manuscript, as the task view gives it (deliveries[].manuscriptPdf, and researchState.currentManuscriptPdf for the stage of
 * the current manuscript). status: of the latest attempt (pending: none finished yet, or its job is queued or compiling); current: the
 * latest available PDF; latestError, latestWarning as for a reading version (the warning names missing characters and what the attempt
 * went on despite); format and mainFile of the shown attempt (the current one, else the latest); authorSnapshot (decision D12): the
 * snapshot version the shown attempt of a Markdown manuscript was typeset with and the task's version now, with a note when they differ
 * (nothing is compiled again by itself); sourceBundle: the route of the shown attempt's source bundle, when it compiled something.
 */
export interface ManuscriptPdfView {
  stageId: StageId;
  status: "pending" | "available" | "failed" | "unreadable";
  current: { attemptId: string; pdfPath: string } | null;
  attempts: number;
  job: { reason: string; state: "queued" | "compiling" } | null;
  latestError: string | null;
  latestWarning: string | null;
  format: "markdown" | "revtex" | "none" | null;
  mainFile: string | null;
  authorSnapshot: { used: number | null; current: number | null; note: string | null };
  sourceBundle: string | null;
}

/**
 * M13a part D (design Part D; decisions D23, D25; UI-26's data, the page in part E): the local part of the Final Report as the task view
 * gives it, from final/local-conclusions.jsonl (pure read). current: the latest version written for the Final Report delivery the task has
 * now, or null; versions: every version, oldest first, those written for an earlier delivery of the Final Report (it was redone since)
 * marked so (earlierDelivery true, only when the records show it: the delivery record names another delivery, or the Final Report is no
 * longer delivered after a completed redo; null, with a note that says why, when that is not known now: the delivery record cannot be
 * read, a redo is pending, the run state cannot be read); pendingReason: why there is no current version (the Final Report is not
 * delivered, a redo is pending, a PDF of the task compiles, or it is written at the next local action), or, with a current version, that
 * a PDF of the task is still queued or compiling in this process, so a newer version may follow; null otherwise (written, and no PDF of
 * the task waiting); unreadable: the index could not be read.
 */
export interface LocalConclusionView {
  current: { n: number; path: string; generatedAt: string; trigger: string } | null;
  versions: { n: number; path: string; sha256: string; generatedAt: string; trigger: string; earlierDelivery: boolean | null; note: string | null }[];
  pendingReason: string | null;
  unreadable: string | null;
}

/** What the view says about characters missing from a reading version's PDF (M9 F1), or null when none are. */
export function missingCharactersWarning(recorded: readonly MissingCharacter[] | undefined): string | null {
  // Read as recorded in status.json: entries that are not of the recorded shape are left out.
  const missing = (Array.isArray(recorded) ? recorded : []).filter((item: MissingCharacter | null) => item && typeof item.character === "string"
    && typeof item.codePoint === "string" && Number.isSafeInteger(item.count) && item.count > 0);
  if (!missing.length) return null;
  const total = missing.reduce((sum, item) => sum + item.count, 0);
  // The same character missing from two fonts is named once, with its occurrences added.
  const byCharacter = new Map<string, { character: string; codePoint: string; count: number }>();
  for (const item of missing) {
    const entry = byCharacter.get(item.codePoint) ?? { character: item.character, codePoint: item.codePoint, count: 0 };
    entry.count += item.count;
    byCharacter.set(item.codePoint, entry);
  }
  return `${total} character${total === 1 ? "" : "s"} of the stage text ${total === 1 ? "has" : "have"} no glyph in the fonts of the reading version and ${total === 1 ? "is" : "are"} missing from its PDF: `
    + `${[...byCharacter.values()].map(item => `${item.character} (${item.codePoint}) ×${item.count}`).join(", ")}. The stage files keep them.`;
}

export const METADATA_PATH = "service/metadata.json";
export const AUTHORS_DIRECTORY = "service/authors";
// M11a: the execution configuration and the reviewer model choice are read by program execution and by the engine too
// (executionConfig.ts, reviewer.ts); their paths and shapes are defined there and exported here as before.
export { DEFAULT_PROGRAM_OUTPUT_BYTES, DEFAULT_PROGRAM_TIMEOUT_MS, EXECUTION_CONFIG_PATH, RUN_CONFIG_PATH, WORKING_DIRECTORY, type ExecutionConfig, type ServiceRunConfig };
export const USER_TOOLS_PATH = "service/user-tools.jsonl";
/** M7: the text output of a user tool request, one file per operation (kept out of the record so the view stays small). */
export const USER_TOOLS_OUTPUT_DIRECTORY = "service/user-tools";
export const TIMERS_DIRECTORY = "service/timers";
/** Largest upload accepted (bytes); the /api/v4 JSON limit of 64 MiB carries its base64 form. */
export const UPLOAD_BYTE_LIMIT = 40 * 1024 * 1024;
/** shared/release-capabilities.json (same depth from src and dist): the existing primary artifact kinds of each navigator stage. */
const RELEASE_CAPABILITIES = new URL("../../../../shared/release-capabilities.json", import.meta.url);
let legacyArtifactKinds: Promise<Map<string, string[]> | null> | null = null;
/** The existing interface's primary artifact kinds by stage id (read once; null when the file cannot be read). */
export function artifactKindsByStage(): Promise<Map<string, string[]> | null> {
  legacyArtifactKinds ??= fs.readFile(RELEASE_CAPABILITIES, "utf8").then(text => {
    const stages = (JSON.parse(text) as { stages?: { stageId?: unknown; artifactKinds?: unknown }[] }).stages ?? [];
    return new Map(stages.filter(stage => typeof stage.stageId === "string" && Array.isArray(stage.artifactKinds))
      .map(stage => [stage.stageId as string, (stage.artifactKinds as unknown[]).filter((kind): kind is string => typeof kind === "string")]));
  }, () => null);
  return legacyArtifactKinds;
}

/** The real path of an existing entry, links and junctions resolved and short names made long (the operating system's own resolution). */
const realpathNative = (target: string) => new Promise<string>((resolve, reject) => realpathCallback.native(target, (error, resolved) => (error ? reject(error) : resolve(resolved))));

/** sha256 and size of a file, read as a stream (pure read). */
async function fileDigest(absolutePath: string): Promise<{ bytes: number; sha256: string } | null> {
  try {
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of createReadStream(absolutePath)) { hash.update(chunk as Buffer); bytes += (chunk as Buffer).length; }
    return { bytes, sha256: hash.digest("hex") };
  } catch { return null; }
}

/** An author profile of the task snapshot: the fields of the existing author settings, all text. */
export interface AuthorProfile { id: string; name: string; affiliation: string; address: string; email: string; orcid: string; fund: string }
export const AUTHOR_FIELDS = ["id", "name", "affiliation", "address", "email", "orcid", "fund"] as const;

/** service/metadata.json: display metadata only (never a scientific state or a stop command). */
export interface TaskMetadata { schemaVersion: 1; title: string; archived: boolean; revision: number; updatedAt: string }
/** service/authors/authors-NNNN.json: one version of the task's author snapshot; earlier versions are kept. */
/** source origin_task_at_link (M10a part B): the first snapshot of a linked run, copied from its origin task's current snapshot (originTaskId). */
export interface AuthorSnapshot { schemaVersion: 1; version: number; savedAt: string; source: "defaults_at_creation" | "user" | "origin_task_at_link"; originTaskId?: string; authors: AuthorProfile[] }
/**
 * service/user-tools.jsonl: one line per tool request the user made by hand (provenance: user action). params:
 * as sent; executed (M7): the request as executed (documented keys, clamped values); notes: the parameters
 * read leniently; outputPath: the text output (records before M7 keep it inline as output).
 */
export interface UserToolRecord {
  schemaVersion: 1; operationId: string; at: string; origin: "user"; tool: string; params: Record<string, unknown>;
  status: "completed" | "failed" | "not_executed" | "interrupted" | "not_obtained" | "cancelled"; summary: string; output?: string; files?: string[];
  executed?: Record<string, unknown>; notes?: string[]; outputPath?: string; outputBytes?: number;
  /** M7: the registered safety limits that shaped the result (check registry entries of kind limit). */
  limits?: string[];
}

export interface CreateTaskInput {
  title?: unknown;
  userGoal?: unknown;
  source?: unknown;
  modelId?: unknown;
}

/** Rejections, technical pauses, local defects and user controls of run/events.jsonl, by class (charter 12). */
function countsByClass(events: ReadonlyArray<Record<string, unknown>>): Record<string, number> {
  const byClass: Record<string, number> = {};
  for (const event of events) if (["rejection", "technical_pause", "local_defect", "user_control"].includes(String(event.kind))) byClass[String(event.class)] = (byClass[String(event.class)] ?? 0) + 1;
  return byClass;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const shown = (value: unknown) => (value === undefined ? "(missing)" : JSON.stringify(value)?.slice(0, 300) ?? String(value));
const hasControlCharacters = (value: string, allowWhitespace = false) => [...value].some(character => {
  const code = character.charCodeAt(0);
  return code < 32 && !(allowWhitespace && [9, 10, 13].includes(code));
});

/** A problem with an operation's parameters, answered through the registry (operation-input-invalid). */
export interface InputProblem { location: string; value: string; acceptable: string }

/** What a value is, without its content: the kind of value a rejected author field or list was given. */
function kindOf(value: unknown): string {
  if (value === undefined) return "(missing)";
  if (value === null) return "null";
  if (Array.isArray(value)) return `a list of ${value.length} item${value.length === 1 ? "" : "s"}`;
  if (typeof value === "string") return `text of ${value.length} character${value.length === 1 ? "" : "s"}`;
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

/**
 * The first problem of an author list. Author details (names, addresses, e-mail addresses) are kept only in
 * service/, which no tool reads; a rejection is recorded in run/events.jsonl, which the tools read, so its value
 * names the position, the field and the rule broken, never a field's content (M7 review: a rejected save
 * copied an author's e-mail address into run/events.jsonl, from where read_file gave it to the model).
 */
export function authorProblem(value: unknown, where: string): InputProblem | null {
  const acceptable = "a list of at most 50 author profiles, each an object with the text fields id (non-empty, unique), name, affiliation, address, email, orcid and fund";
  if (!Array.isArray(value)) return { location: where, value: `${kindOf(value)}, not a list`, acceptable };
  if (value.length > 50) return { location: where, value: `a list of ${value.length} profiles`, acceptable };
  const ids = new Map<string, number>();
  for (const [index, author] of value.entries()) {
    const at = `${where}[${index}]`;
    if (!isRecord(author)) return { location: at, value: `${kindOf(author)}, not an object`, acceptable };
    const unknown = Object.keys(author).filter(key => !(AUTHOR_FIELDS as readonly string[]).includes(key));
    // A key is named only when it looks like a field name (letters, digits, _ or -); anything else could be content.
    if (unknown.length) return { location: at, value: `${unknown.length === 1 ? "an unknown key" : `${unknown.length} unknown keys`}: ${unknown.slice(0, 5)
      .map(key => (/^[A-Za-z_][A-Za-z0-9_-]{0,39}$/.test(key) ? key : "(a key that is not a field name)")).join(", ")}${unknown.length > 5 ? ", …" : ""}`, acceptable };
    for (const field of AUTHOR_FIELDS) {
      const entry = author[field];
      const limit = field === "id" ? 160 : 2000;
      if (typeof entry !== "string") return { location: `${at}.${field}`, value: `${kindOf(entry)}, not text`, acceptable };
      if (entry.length > limit) return { location: `${at}.${field}`, value: `text of ${entry.length} characters, longer than ${limit}`, acceptable };
      const characters = [...entry];
      const position = characters.findIndex(character => character.charCodeAt(0) < 32 && ![9, 10, 13].includes(character.charCodeAt(0)));
      if (position >= 0)
        return { location: `${at}.${field}`, value: `text with the control character U+${characters[position].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")} at character ${position + 1}`, acceptable };
    }
    const id = author.id as string;
    if (!id.trim()) return { location: `${at}.id`, value: "empty or blank text", acceptable };
    if (ids.has(id)) return { location: `${at}.id`, value: `the same id as ${where}[${ids.get(id)}]`, acceptable };
    ids.set(id, index);
  }
  return null;
}

const cleanAuthors = (value: readonly Record<string, unknown>[]): AuthorProfile[] =>
  value.map(author => Object.fromEntries(AUTHOR_FIELDS.map(field => [field, String(author[field] ?? "")])) as unknown as AuthorProfile);

function titleProblem(value: unknown, where: string): InputProblem | null {
  if (typeof value === "string" && value.trim() && value.length <= 500 && !hasControlCharacters(value)) return null;
  return { location: where, value: shown(value), acceptable: "a non-empty title of at most 500 characters without control characters" };
}

export interface UploadInput { fileName?: unknown; mediaType?: unknown; contentBase64?: unknown }

function uploadProblem(input: UploadInput, where: string): InputProblem | { bytes: Buffer; fileName: string; mediaType: string } {
  if (typeof input.fileName !== "string" || !input.fileName.trim() || input.fileName.length > 500)
    return { location: `${where}.fileName`, value: shown(input.fileName), acceptable: "the file's name as non-empty text" };
  if (typeof input.contentBase64 !== "string" || input.contentBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.contentBase64))
    return { location: `${where}.contentBase64`, value: `${typeof input.contentBase64 === "string" ? `${input.contentBase64.length} characters that are not base64` : shown(input.contentBase64)}`, acceptable: "the file's original bytes, base64-encoded" };
  const bytes = Buffer.from(input.contentBase64, "base64");
  if (!bytes.length || bytes.length > UPLOAD_BYTE_LIMIT)
    return { location: `${where}.contentBase64`, value: `${bytes.length} bytes`, acceptable: `a non-empty file of at most ${UPLOAD_BYTE_LIMIT} bytes` };
  if (input.mediaType !== undefined && (typeof input.mediaType !== "string" || input.mediaType.length > 200))
    return { location: `${where}.mediaType`, value: shown(input.mediaType), acceptable: "a media type as text, or no value" };
  return { bytes, fileName: input.fileName, mediaType: typeof input.mediaType === "string" && input.mediaType.trim() ? input.mediaType.trim() : "application/octet-stream" };
}

const isProblem = (value: unknown): value is InputProblem => isRecord(value) && typeof value.location === "string" && typeof value.acceptable === "string";

/** A user goal from the creation form; every field optional (charter 9.3). */
function goalInput(value: unknown): UserGoalInput | InputProblem {
  if (value === undefined || value === null) return {};
  const fields = ["researchQuestion", "submissionPotential", "focusOrExclusions", "resources"] as const;
  if (!isRecord(value) || Object.keys(value).some(key => !(fields as readonly string[]).includes(key)))
    return { location: "userGoal", value: shown(value), acceptable: `an object with optional text fields ${fields.join(", ")}` };
  const goal: UserGoalInput = {};
  for (const field of fields) {
    const entry = value[field];
    if (entry === undefined || entry === null) continue;
    if (typeof entry !== "string" || entry.length > 100_000) return { location: `userGoal.${field}`, value: shown(entry), acceptable: "text, or no value" };
    goal[field] = entry;
  }
  return goal;
}

export interface TaskSummary {
  taskId: string;
  flowId: string;
  flowLabel: "lightweight";
  title: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  createdDefinitionVersion: string;
  machine: EngineView["machine"];
  /** waiting_user and technical_pause are shown and counted separately (charter 7.1). */
  stateClass: "executing" | "waiting_user" | "technical_pause" | "flow_complete";
  position: { stageId: StageId | null; stageLabel: string | null; delivered: number; total: number };
  auto: boolean;
  busy: boolean;
  requestCount: number;
  fileCount: number;
  /** M10a part B: the task this linked run was created from, and the boundary (task.json linkedFrom); null for other tasks. */
  linkedFrom: { taskId: string; boundaryStageId: StageId } | null;
}

/** Reads and service-owned writes of lightweight tasks. */
export class LightweightTasks {
  private readonly serial = new Map<string, Promise<unknown>>();

  constructor(readonly tasksRoot: string, private readonly options: {
    /** Historical storage roots are lookup-only at startup; new tasks always use tasksRoot. */
    fallbackRoots?: readonly string[];
    clock?: () => Date;
    /** Store options of service writes (tests inject failures and crashes). */
    store?: StoreOptions;
    readDefaultAuthors?: () => Promise<readonly unknown[] | null>;
    detectPython?: () => Promise<string | null>;
    /** Whether a call is in flight in this process (the deadline timer the view shows is running). */
    isCallRunning?: (root: string, callId: string) => boolean;
    /** Recent service failures of a task (shown in its view). */
    recentErrors?: (taskId: string) => ServiceErrorRecord[];
    /** The PDF job (of a kind: M13a B3; the reading version when not given) queued or compiling for a stage in this process. */
    pdfJob?: (root: string, stageId: StageId, kind?: PdfKind) => { reason: string; state: "queued" | "compiling" } | null;
    /** M13a part D: whether a PDF job of the task is queued or compiling in this process (the local part of the Final Report waits for it). */
    pdfBusy?: (root: string) => boolean;
    /** Whether this process holds Auto off for the task although control.json says on (an Auto off or a stop that could not be saved). */
    isAutoHeld?: (taskId: string) => boolean;
    /** M11a: the program runs of a task running in this process now (tools/python.ts), for the execution timer of the view. */
    runningPrograms?: (root: string) => ExecutionRecord[];
    /** M12a part B2 (decisions D13, D14): the model prices declared now (model-prices.json, the file the engines read); none when absent. */
    modelPrices?: () => Promise<ModelPricesReading>;
    /** M12a part B2 (charter 9.1, decision D23): the output setting, transport guards and call deadline of the model channel. */
    channelLimits?: () => ChannelLimits;
    /**
     * M12a part C (review ruling F1): the stages that release the writing reserve as the engines of this service judge it
     * (runtimeDefaults(engine.runtime).budget.reserveReleaseStages), so the view's reserve is the engine's; the definition's when not given.
     */
    reserveReleaseStages?: readonly StageId[];
  } = {}) {}

  now(): string { return (this.options.clock?.() ?? new Date()).toISOString(); }

  get readRoots(): string[] { return [...new Set([this.tasksRoot, ...(this.options.fallbackRoots ?? [])].map(root => path.resolve(root)))]; }

  assertRoots(): void { for (const root of this.readRoots) assertPlainTaskRoot(root); }

  root(taskId: string): string {
    if (!isTaskId(taskId)) throw new TaskNotFound(String(taskId));
    this.assertRoots();
    const found = this.readRoots.map(root => path.join(root, taskId)).filter(root => {
      try { lstatSync(root); return true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
    });
    if (found.length > 1) throw new TaskLocationConflict(taskId);
    const root = found[0] ?? path.join(path.resolve(this.tasksRoot), taskId);
    // Do not follow a task-directory link before the store's own per-file boundary checks.
    assertPlainTaskRoot(root);
    return root;
  }

  store(taskId: string): FileRunStore { return new FileRunStore(this.root(taskId), this.options.store); }

  async exists(taskId: string): Promise<boolean> {
    if (!isTaskId(taskId)) return false;
    return (await this.store(taskId).pathKind("task.json")) === "file";
  }

  async requireTask(taskId: string): Promise<string> {
    if (!await this.exists(taskId)) throw new TaskNotFound(String(taskId));
    return this.root(taskId);
  }

  /** Discovery only: union ids without selecting a copy. Each actual access still resolves its identity or refuses it. */
  async ids(): Promise<string[]> {
    this.assertRoots();
    const ids = new Set<string>();
    for (const root of this.readRoots) {
      let names: string[];
      try { names = await fs.readdir(root); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
      for (const name of names.filter(isTaskId)) {
        ids.add(name);
      }
    }
    return [...ids].sort();
  }

  /** Runs service writes of one task one after another in this process. */
  exclusive<T>(taskId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.serial.get(taskId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(action);
    this.serial.set(taskId, next.catch(() => undefined));
    return next;
  }

  /** Rejects a service operation through the registry (recorded in the task's run/events.jsonl as a user action). */
  async reject(taskId: string, origin: OperationOrigin, problem: InputProblem, stageId: StageId | null = null): Promise<OperationRejection> {
    const store = this.store(taskId);
    return rejectOperation(new RunLog(store, () => this.now()), "operation-input-invalid", origin, { stageId, ...problem });
  }

  /** flowId of the task compared with this service's flow (charter 1.1); a task of another flow is never written by the service. */
  async ownFlow(taskId: string): Promise<boolean> {
    const identity = checkTaskIdentity(await this.store(taskId).readJson<unknown>("task.json").catch(() => null), LIGHTWEIGHT_FLOW_ID);
    return identity.kind !== "flow_mismatch";
  }

  // ---------------------------------------------------------------- creation

  /**
   * Creates a task: the immutable identity, the user goal record, the author snapshot taken from the
   * default authors, the title, and any source files (registered as user-provided) or source reference,
   * all in the engine's staging directory so a crash never leaves a partial task. The run waits for the
   * user with Auto off; nothing is sent (charter 9.3, 11).
   */
  async create(input: CreateTaskInput): Promise<{ taskId: string } | { problem: InputProblem }> {
    this.assertRoots();
    const goal = goalInput(input.userGoal);
    if (isProblem(goal)) return { problem: goal };
    if (input.title !== undefined && input.title !== null) { const problem = titleProblem(input.title, "title"); if (problem) return { problem }; }
    if (input.modelId !== undefined && input.modelId !== null && (typeof input.modelId !== "string" || !input.modelId.trim()))
      return { problem: { location: "modelId", value: shown(input.modelId), acceptable: "the id of a registered model as text, or no value (manual channel)" } };
    const now = this.now();
    const extraFiles: { path: string; content: string | Uint8Array }[] = [];
    const registry: string[] = [];
    const source = input.source;
    if (source !== undefined && source !== null) {
      if (!isRecord(source) || Object.keys(source).some(key => !["reference", "files"].includes(key)))
        return { problem: { location: "source", value: shown(source), acceptable: "an object with an optional reference (text, such as an arXiv identifier) and optional files (uploads)" } };
      if (source.reference !== undefined && (typeof source.reference !== "string" || !source.reference.trim() || source.reference.length > 10_000))
        return { problem: { location: "source.reference", value: shown(source.reference), acceptable: "the source reference as non-empty text" } };
      if (source.files !== undefined && (!Array.isArray(source.files) || source.files.length > 50))
        return { problem: { location: "source.files", value: shown(source.files), acceptable: "a list of at most 50 uploads" } };
      const uploads: { fileName: string; mediaType: string; bytes: Buffer; note?: string }[] = [];
      if (typeof source.reference === "string")
        uploads.push({ fileName: "source-reference.txt", mediaType: "text/plain", bytes: Buffer.from(`${source.reference.trim()}\n`, "utf8"), note: "Source reference entered by the user when the task was created." });
      for (const [index, file] of ((source.files as unknown[] | undefined) ?? []).entries()) {
        const upload = uploadProblem(isRecord(file) ? file : {}, `source.files[${index}]`);
        if (isProblem(upload)) return { problem: upload };
        uploads.push(upload);
      }
      for (const upload of uploads) {
        const fileId = newFileId();
        const relative = `uploads/${fileId}/${uploadFileName(upload.fileName)}`;
        extraFiles.push({ path: relative, content: upload.bytes });
        registry.push(JSON.stringify(registrationLine({ fileId, path: relative, originalName: upload.fileName, mediaType: upload.mediaType, bytes: upload.bytes, at: now, note: upload.note })));
      }
    }
    if (registry.length) extraFiles.push({ path: FILE_REGISTRY_PATH, content: `${registry.join("\n")}\n` });
    const authors = await this.defaultAuthors();
    extraFiles.push({ path: `${AUTHORS_DIRECTORY}/authors-0001.json`, content: `${JSON.stringify({ schemaVersion: 1, version: 1, savedAt: now, source: "defaults_at_creation", authors } satisfies AuthorSnapshot, null, 2)}\n` });
    const title = typeof input.title === "string" && input.title.trim() ? input.title.trim() : "New research task";
    extraFiles.push({ path: METADATA_PATH, content: `${JSON.stringify({ schemaVersion: 1, title, archived: false, revision: 0, updatedAt: now } satisfies TaskMetadata, null, 2)}\n` });
    const root = await LightweightEngine.createTask(this.tasksRoot, {
      userGoal: goal, researchNote: "", extraFiles, technicalRescue: true, clock: this.options.clock, store: this.options.store,
      ...(typeof input.modelId === "string" ? { modelId: input.modelId.trim() } : {}),
    });
    return { taskId: path.basename(root) };
  }

  /** New-task defaults only: null means unconfigured and uses the owner-selected
   * example. Explicit empty/user lists and existing task snapshots are not filled. */
  async defaultAuthors(): Promise<AuthorProfile[]> {
    const defaults = await this.options.readDefaultAuthors?.().catch(() => []) ?? null;
    if (defaults === null) return [{ ...BUILTIN_AUTHOR_EXAMPLE }];
    return authorProblem(defaults, "default authors") ? [] : cleanAuthors(defaults as Record<string, unknown>[]);
  }

  // ---------------------------------------------------------------- metadata

  async readMetadata(taskId: string): Promise<TaskMetadata> {
    const stored = await this.store(taskId).readOptionalJson<TaskMetadata>(METADATA_PATH).catch(() => null);
    if (stored && typeof stored.title === "string" && typeof stored.archived === "boolean") return stored;
    const identity = await this.store(taskId).readOptionalJson<TaskIdentity>("task.json").catch(() => null);
    return { schemaVersion: 1, title: "New research task", archived: false, revision: 0, updatedAt: identity?.createdAt ?? new Date(0).toISOString() };
  }

  /** Title and archive state (display only; archiving never stops or deletes anything). */
  async editMetadata(taskId: string, input: { title?: unknown; archived?: unknown }, origin: OperationOrigin = "user"): Promise<TaskMetadata | { rejection: OperationRejection }> {
    if (input.title !== undefined) { const problem = titleProblem(input.title, "title"); if (problem) return { rejection: await this.reject(taskId, origin, problem) }; }
    if (input.archived !== undefined && typeof input.archived !== "boolean")
      return { rejection: await this.reject(taskId, origin, { location: "archived", value: shown(input.archived), acceptable: "true or false" }) };
    if (input.title === undefined && input.archived === undefined)
      return { rejection: await this.reject(taskId, origin, { location: "metadata", value: "no title and no archived value", acceptable: "a title, an archived value, or both" }) };
    return this.exclusive(taskId, async () => {
      const current = await this.readMetadata(taskId);
      const next: TaskMetadata = { ...current, ...(typeof input.title === "string" ? { title: input.title.trim() } : {}),
        ...(typeof input.archived === "boolean" ? { archived: input.archived } : {}), revision: current.revision + 1, updatedAt: this.now() };
      await this.store(taskId).writeJson(METADATA_PATH, next);
      return next;
    });
  }

  // ---------------------------------------------------------------- authors

  async authorVersions(taskId: string): Promise<number[]> {
    const names = await this.store(taskId).list(AUTHORS_DIRECTORY).catch(() => [] as string[]);
    return names.map(name => /^authors-(\d{4,})\.json$/.exec(name)?.[1]).filter((value): value is string => Boolean(value)).map(Number).sort((a, b) => a - b);
  }

  async readAuthors(taskId: string): Promise<AuthorSnapshot | null> {
    const version = (await this.authorVersions(taskId)).at(-1);
    if (version === undefined) return null;
    return this.store(taskId).readJson<AuthorSnapshot>(`${AUTHORS_DIRECTORY}/authors-${String(version).padStart(4, "0")}.json`);
  }

  /** A new version of the task's author snapshot; earlier versions and delivered files are never rewritten (charter 10). */
  async saveAuthors(taskId: string, authors: unknown, origin: OperationOrigin = "user"): Promise<AuthorSnapshot | { rejection: OperationRejection }> {
    const problem = authorProblem(authors, "authors");
    if (problem) return { rejection: await this.reject(taskId, origin, problem) };
    return this.exclusive(taskId, async () => {
      const version = ((await this.authorVersions(taskId)).at(-1) ?? 0) + 1;
      const snapshot: AuthorSnapshot = { schemaVersion: 1, version, savedAt: this.now(), source: "user", authors: cleanAuthors(authors as Record<string, unknown>[]) };
      await this.store(taskId).writeJson(`${AUTHORS_DIRECTORY}/authors-${String(version).padStart(4, "0")}.json`, snapshot);
      return snapshot;
    });
  }

  // ---------------------------------------------------------------- execution configuration

  /**
   * The saved configuration, or the default (no Python chosen, working/, the runtime default time and output limits); detect adds
   * the Python the settings detected (cached runtime information), which program execution uses when none is chosen (M11a).
   * outputBytes (M11a) is the default for a configuration saved before it. Pure read.
   */
  async readExecutionConfig(taskId: string, detect = false): Promise<ExecutionConfig & { outputBytes: number; configured: boolean; detectedPython: string | null }> {
    const stored = await this.store(taskId).readOptionalJson<ExecutionConfig>(EXECUTION_CONFIG_PATH).catch(() => null);
    const detectedPython = detect ? await this.options.detectPython?.().catch(() => null) ?? null : null;
    if (stored) return { ...stored, outputBytes: stored.outputBytes ?? DEFAULT_PROGRAM_OUTPUT_BYTES, configured: true, detectedPython };
    return { ...defaultExecutionConfig(), outputBytes: DEFAULT_PROGRAM_OUTPUT_BYTES, configured: false, detectedPython };
  }

  /**
   * Whether a directory of the task lies in its working/ directory also on disk: the directory (or its
   * nearest existing parent) is resolved through links and junctions and compared with the task's real
   * working/ directory, so a junction under working/ that leads elsewhere is not accepted.
   */
  private async realInsideWorking(root: string, relative: string): Promise<boolean> {
    try {
      const expected = path.join(await realpathNative(root), WORKING_DIRECTORY);
      const parts = relative.split("/");
      for (let depth = parts.length; depth >= 0; depth--) {
        const probe = path.join(root, ...parts.slice(0, depth));
        let real: string;
        try { real = await realpathNative(probe); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
        const candidate = path.join(real, ...parts.slice(depth));
        const inside = path.relative(expected, candidate);
        return inside === "" || (!inside.startsWith("..") && !path.isAbsolute(inside));
      }
      return false;
    } catch { return false; }
  }

  /**
   * Saves the configured Python and the program working directory. The working directory must lie in
   * the task's working/ directory (charter 9.3; given relative to the task or as an absolute path
   * inside it), also once links and junctions on disk are resolved; anything else is rejected through
   * the registry. Program execution (M11a, tools/python.ts) checks the directory again, on disk, before every run.
   */
  async saveExecutionConfig(taskId: string, input: Record<string, unknown>, origin: OperationOrigin = "user"): Promise<ExecutionConfig | { rejection: OperationRejection }> {
    const root = this.root(taskId);
    const unknown = Object.keys(input).filter(key => !["pythonExecutable", "workingDirectory", "timeoutMs", "outputBytes"].includes(key));
    if (unknown.length) return { rejection: await this.reject(taskId, origin, { location: `execution-config: ${unknown.join(", ")}`, value: shown(unknown), acceptable: "only pythonExecutable, workingDirectory, timeoutMs and outputBytes" }) };
    const previous = await this.readExecutionConfig(taskId);
    const python = input.pythonExecutable === undefined ? previous.pythonExecutable : input.pythonExecutable;
    if (python !== null && (typeof python !== "string" || !path.isAbsolute(python) || !/python[^/\\]*(?:\.exe)?$/i.test(python)))
      return { rejection: await this.reject(taskId, origin, { location: "execution-config: pythonExecutable", value: shown(python), acceptable: "an absolute path to a Python executable, or null" }) };
    if (typeof python === "string") {
      const stat = await fs.stat(python).catch(() => null);
      if (!stat?.isFile()) return { rejection: await this.reject(taskId, origin, { location: "execution-config: pythonExecutable", value: shown(python), acceptable: "an absolute path to an existing Python executable, or null" }) };
    }
    const requested = input.workingDirectory === undefined ? previous.workingDirectory : input.workingDirectory;
    const working = path.join(root, WORKING_DIRECTORY);
    let relative: string | null = null;
    if (typeof requested === "string" && requested.trim()) {
      const absolute = path.isAbsolute(requested) ? path.resolve(requested) : path.resolve(root, requested);
      const inside = path.relative(working, absolute);
      if (inside === "" || (!inside.startsWith("..") && !path.isAbsolute(inside))) {
        try { relative = normalizeTaskPath(path.relative(root, absolute).split(path.sep).join("/")); } catch { relative = null; }
      }
    }
    if (relative && !await this.realInsideWorking(root, relative)) relative = null;
    if (!relative) return { rejection: await this.reject(taskId, origin, { location: "execution-config: workingDirectory", value: shown(requested),
      acceptable: `a directory inside the task's working/ directory (${working}), given as "working" or "working/<name>" or as an absolute path inside it` }) };
    const timeoutMs = input.timeoutMs === undefined ? previous.timeoutMs : input.timeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || (timeoutMs as number) < PROGRAM_TIMEOUT_RANGE.min || (timeoutMs as number) > PROGRAM_TIMEOUT_RANGE.max)
      return { rejection: await this.reject(taskId, origin, { location: "execution-config: timeoutMs", value: shown(timeoutMs), acceptable: `an integer number of milliseconds from ${PROGRAM_TIMEOUT_RANGE.min} to ${PROGRAM_TIMEOUT_RANGE.max}` }) };
    // M11a: the output limit of a program run (standard output and standard error together; check registry python-output-limit).
    const outputBytes = input.outputBytes === undefined ? previous.outputBytes : input.outputBytes;
    if (!Number.isSafeInteger(outputBytes) || (outputBytes as number) < PROGRAM_OUTPUT_RANGE.min || (outputBytes as number) > PROGRAM_OUTPUT_RANGE.max)
      return { rejection: await this.reject(taskId, origin, { location: "execution-config: outputBytes", value: shown(outputBytes), acceptable: `an integer number of bytes from ${PROGRAM_OUTPUT_RANGE.min} to ${PROGRAM_OUTPUT_RANGE.max}` }) };
    const config: ExecutionConfig = { schemaVersion: 1, pythonExecutable: python as string | null, workingDirectory: relative, timeoutMs: timeoutMs as number, outputBytes: outputBytes as number, savedAt: this.now() };
    return this.exclusive(taskId, async () => { await this.store(taskId).writeJson(EXECUTION_CONFIG_PATH, config); return config; });
  }

  // ---------------------------------------------------------------- run configuration kept by the service

  /**
   * The reviewer model as the view shows it, read by the engine's own strict rule (reviewer.ts readReviewerModel: a missing
   * file is none chosen; a file that cannot be read, or that names no valid choice, is a storage failure, and a review call
   * then pauses as storage_io). M11a review, chunk 5: such a file is never shown as "none chosen" (before, the view read it
   * as null, so the page showed "Same as the author model" while the engine paused, and showed an invalid value as chosen);
   * reviewerModelUnreadable says why it cannot be used, and reviewerModelId is then null. Pure read.
   */
  async readRunConfig(taskId: string): Promise<{ reviewerModelId: string | null; reviewerModelUnreadable: string | null }> {
    try { return { reviewerModelId: await readReviewerModel(this.store(taskId)), reviewerModelUnreadable: null }; }
    catch (error) { return { reviewerModelId: null, reviewerModelUnreadable: error instanceof Error ? error.message : String(error) }; }
  }

  async saveReviewerModel(taskId: string, reviewerModelId: string | null): Promise<ServiceRunConfig> {
    return this.exclusive(taskId, () => writeReviewerModel(this.store(taskId), reviewerModelId, this.now()));
  }

  // ---------------------------------------------------------------- user files

  /**
   * Keeps the original bytes under uploads/<fileId>/<name>, then registers the file as user-provided
   * in run/files.jsonl (bytes first, so a registered file always has its bytes; bytes written without
   * a registration are never offered). The next request lists it at level three.
   */
  async addFile(taskId: string, input: UploadInput, origin: OperationOrigin = "user"): Promise<RegisteredFile | { rejection: OperationRejection }> {
    const upload = uploadProblem(input, "file");
    if (isProblem(upload)) return { rejection: await this.reject(taskId, origin, upload) };
    return this.exclusive(taskId, async () => {
      const store = this.store(taskId);
      const fileId = newFileId();
      const relative = `uploads/${fileId}/${uploadFileName(upload.fileName)}`;
      const at = this.now();
      await store.writeText(relative, upload.bytes);
      // Serialized with the registrations of tool operations of the same task (provenance.ts).
      await appendRegistryLines(store, [registrationLine({ fileId, path: relative, originalName: upload.fileName, mediaType: upload.mediaType, bytes: upload.bytes, at })]);
      return (await readFileRegistry(store)).find(file => file.fileId === fileId)!;
    });
  }

  /** Marks a file no longer used (its bytes stay; later requests no longer list it). null: no such file. */
  async markFileUnused(taskId: string, fileId: string): Promise<RegisteredFile | null> {
    if (!FILE_ID_PATTERN.test(fileId)) return null;
    return this.exclusive(taskId, async () => {
      const store = this.store(taskId);
      const file = (await readFileRegistry(store)).find(item => item.fileId === fileId);
      if (!file) return null;
      if (file.status === "in_use") await appendRegistryLines(store, [{ schemaVersion: 1, event: "unused", fileId, path: file.path, requestedBy: "user", at: this.now() }]);
      return (await readFileRegistry(store)).find(item => item.fileId === fileId)!;
    });
  }

  // ---------------------------------------------------------------- user tools

  async recordUserTool(taskId: string, record: UserToolRecord): Promise<void> {
    await this.exclusive(taskId, () => this.store(taskId).appendLine(USER_TOOLS_PATH, JSON.stringify(record)));
  }

  async readUserTools(taskId: string): Promise<UserToolRecord[]> {
    return (await readRunRecords<UserToolRecord>(this.store(taskId), USER_TOOLS_PATH).catch(() => ({ records: [] as UserToolRecord[] }))).records;
  }

  // ---------------------------------------------------------------- pure reads for the routes

  private engine(taskId: string): LightweightEngine { return new LightweightEngine(this.root(taskId)); }

  /** The engine's view without recovery (getState never writes). */
  state(taskId: string): Promise<EngineView> { return this.engine(taskId).getState(); }

  async summary(taskId: string): Promise<TaskSummary> {
    const store = this.store(taskId);
    const [identity, metadata, view, calls, files, linkedFrom] = await Promise.all([
      store.readOptionalJson<TaskIdentity>("task.json").catch(() => null), this.readMetadata(taskId), this.state(taskId),
      store.list("calls").catch(() => [] as string[]), readFileRegistry(store).catch(() => [] as RegisteredFile[]), linkedFromOf(store),
    ]);
    const state = await store.readState().catch(() => null);
    const stageId = view.position?.stageId ?? null;
    const updated = [metadata.updatedAt, state?.updatedAt, identity?.createdAt].filter((value): value is string => typeof value === "string").sort().at(-1) ?? "";
    return {
      taskId, flowId: identity?.flowId ?? "(unreadable)", flowLabel: "lightweight", title: metadata.title, archived: metadata.archived,
      createdAt: identity?.createdAt ?? "", updatedAt: updated, createdDefinitionVersion: identity?.createdDefinitionVersion ?? "",
      machine: view.machine, stateClass: view.machine.kind,
      position: { stageId, stageLabel: stageId ? stageLabel(stageId) : null, delivered: view.position?.delivered.length ?? 0, total: LIGHTWEIGHT_STAGES.length },
      auto: view.control.auto, busy: view.busy, requestCount: calls.filter(name => name.startsWith("call-")).length,
      fileCount: files.filter(file => file.status === "in_use").length,
      linkedFrom,
    };
  }

  async list(includeArchived = false): Promise<TaskSummary[]> {
    const summaries: TaskSummary[] = [];
    for (const taskId of await this.ids()) {
      try {
        const summary = await this.summary(taskId);
        // Archived tasks are hidden unless asked for, except while they are running (archive is not a stop).
        if (!summary.archived || includeArchived || summary.busy || summary.stateClass === "executing") summaries.push(summary);
      } catch { /* a directory that cannot be read is not listed; its own view reports it */ }
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /**
   * The delivered stages with their delivery record and reading version; M13a B3: a manuscript stage whose delivery registered a
   * manuscript (or that has a manuscript PDF status) also its manuscript PDF status (manuscript: null for every other stage). Pure read.
   */
  async deliveries(taskId: string): Promise<Array<{ stageId: StageId; number: number; label: string; record: DeliveryRecord | null; pdf: PdfStageStatus | null; pdfUnreadable: string | null;
    manuscript: { status: PdfStageStatus | null; unreadable: string | null } | null }>> {
    const store = this.store(taskId);
    const state = await store.readState().catch(() => null);
    const result = [];
    for (const stageId of state?.position.delivered ?? []) {
      const record = await store.readOptionalJson<DeliveryRecord>(deliveryPaths(stageId).delivery).catch(() => null);
      let pdf: PdfStageStatus | null = null, pdfUnreadable: string | null = null;
      try { pdf = await readPdfStatus(store, stageId); } catch (error) { pdfUnreadable = error instanceof Error ? error.message : String(error); }
      let manuscript: { status: PdfStageStatus | null; unreadable: string | null } | null = null;
      if (isManuscriptStage(stageId)) {
        manuscript = { status: null, unreadable: null };
        try { manuscript.status = await readManuscriptPdfStatus(store, stageId); } catch (error) { manuscript.unreadable = error instanceof Error ? error.message : String(error); }
        const registered = record ? registeredManuscript({ stageId, body: record.bodyPath, manuscriptFiles: Array.isArray(record.manuscriptFiles) ? record.manuscriptFiles : [] }) : null;
        if (!registered && !manuscript.status && !manuscript.unreadable) manuscript = null;
      }
      result.push({ stageId, number: stageIndex(stageId) + 1, label: stageLabel(stageId), record, pdf, pdfUnreadable, manuscript });
    }
    return result;
  }

  /** The full view of one task for the interface. Pure read. */
  async view(taskId: string) {
    const store = this.store(taskId);
    const [summary, engine, deliveries, files, authors, execution, runConfig, tools] = await Promise.all([
      this.summary(taskId), this.state(taskId), this.deliveries(taskId), readFileRegistry(store).catch(() => [] as RegisteredFile[]),
      this.readAuthors(taskId).catch(() => null), this.readExecutionConfig(taskId), this.readRunConfig(taskId), this.readUserTools(taskId),
    ]);
    let shownCall = engine.openCall;
    const rescueCallId = taskRuntime(this.root(taskId)).technicalRescueCallId;
    if (engine.busy && engine.openCall && rescueCallId && this.options.isCallRunning?.(this.root(taskId), rescueCallId)) {
      const auxiliary = await new CallRecords(store, () => this.now()).readMeta(rescueCallId).catch(() => null);
      if (auxiliary?.technicalRescue?.blockedCallId === engine.openCall.callId && auxiliary.stageId === engine.openCall.stageId
        && auxiliary.status === "sent" && auxiliary.channel === "api")
        shownCall = { callId: rescueCallId, stageId: auxiliary.stageId, status: auxiliary.status, channel: auxiliary.channel };
    }
    // Reuse the existing request timer/Stop control for a live auxiliary API call. The engine's
    // scientific open-call pointer is not replaced and no new UI component or exit is introduced.
    let openCall: (EngineView["openCall"] & { preparedAt?: string; sentAt?: string | null; model?: string; timer?: unknown }) | null = shownCall;
    if (shownCall) {
      const meta = await store.readOptionalJson<CallMeta>(callPaths(shownCall.callId).meta).catch(() => null);
      const saved = await store.readOptionalJson<Record<string, unknown>>(`${TIMERS_DIRECTORY}/${shownCall.callId}.json`).catch(() => null);
      // running: the call is in flight in this process now; otherwise the timer is history (a restart closes it).
      const timer = saved ? { ...saved, running: this.options.isCallRunning?.(this.root(taskId), shownCall.callId) ?? false } : null;
      openCall = { ...shownCall, preparedAt: meta?.preparedAt, sentAt: meta?.history.find(item => item.status === "sent")?.at ?? null, model: meta?.model.id, timer };
    }
    const manualWait = engine.machine.kind === "executing" && engine.machine.activity === "awaiting_manual" && engine.openCall
      ? { callId: engine.openCall.callId, stageId: engine.openCall.stageId, requestPackage: `/api/v4/lightweight/tasks/${taskId}/requests/${engine.openCall.callId}` } : null;
    // M12a part B2: the usage, read once from the call and operation records, gives both the usage view and this run's consumption.
    const usage = await this.usage(taskId, engine.position?.stageId ?? null).catch((error: unknown) => ({ unreadable: error instanceof Error ? error.message : String(error) }));
    const currentManuscript = await this.currentManuscriptView(taskId, engine);
    // Keep the just-delivered stage visible during its boundary wait. A new active stage has
    // its own total; multiple parts, tool rounds and redos of that stage do not reset it.
    const atBoundary = engine.machine.kind === "flow_complete" || (engine.machine.kind === "waiting_user" && !engine.openCall);
    const timingStage = atBoundary ? engine.position?.delivered.at(-1) ?? engine.position?.stageId ?? null : engine.position?.stageId ?? null;
    const stageTiming = await readStageActiveTiming(store, timingStage, this.now(), {
      isCallRunning: callId => this.options.isCallRunning?.(this.root(taskId), callId) ?? false,
      rescueCallId: taskRuntime(this.root(taskId)).technicalRescueCallId,
      // A pause masks the machine as waiting before a non-program tool has returned. The
      // existing process-local ownership, not that display state, identifies its live span.
      toolCallId: engine.busy && taskRuntime(this.root(taskId)).inFlight && engine.openCall
        && !(this.options.isCallRunning?.(this.root(taskId), engine.openCall.callId) ?? false) ? engine.openCall.callId : null,
    });
    return {
      schemaVersion: 1 as const,
      task: summary,
      engine,
      pause: engine.machine.kind === "technical_pause" ? { cause: engine.machine.cause, detail: engine.machine.detail, saved: engine.machine.saved, exits: engine.machine.exits } : null,
      openCall, manualWait,
      stageTiming,
      runConfig: { roundCap: engine.control.roundCap, requestLimit: engine.control.requestLimit, writingReserveRequests: engine.control.writingReserveRequests,
        modelId: engine.control.modelId, reviewerModelId: runConfig.reviewerModelId, reviewerModelUnreadable: runConfig.reviewerModelUnreadable,
        stopAfterStageId: engine.control.stopAfterStageId, auto: engine.control.auto,
        // auto is control.json; autoInThisProcess is false while this process holds Auto off because turning it off could not be saved.
        autoInThisProcess: engine.control.auto && !(this.options.isAutoHeld?.(taskId) ?? false),
        // M12a part B2 (decisions D9, D10, D13): the cost budget (in the currency of the declared prices, usage.cost.currency), the time
        // budget (milliseconds of active time) and the writing reserve of each; null: not set.
        costLimit: engine.control.costLimit, timeLimitMs: engine.control.timeLimitMs, writingReserveCost: engine.control.writingReserveCost,
        writingReserveTimeMs: engine.control.writingReserveTimeMs,
        // M12a review fix batch 2 (findings 9 and 12): the currency each cost value was given in (null: while none was declared, or not set);
        // usage.costCurrency says what each is read in and why one is not applied.
        costCurrency: engine.control.costCurrency ?? null, writingReserveCostCurrency: engine.control.writingReserveCostCurrency ?? null },
      /**
       * M12a part B2 (charter 9.2; design R11, R15; decisions D10-D14): what the task's records say it has used and the budget as the
       * engine judges it before a request (budget.ts, the same functions, for the same records: applies and reason are the engine's), or
       * { unreadable } when the call records cannot be listed. Shown as given: a page never judges the budget itself.
       */
      usage: "unreadable" in usage ? null : usage.view,
      usageUnreadable: "unreadable" in usage ? usage.unreadable : null,
      /**
       * M12a part B2 (charter 9.1; design R16, decision D23): the output setting sent with a request, the transport's byte guards and the
       * call deadline in effect, each apart from the task's budget; null when this service has no model channel.
       */
      limits: this.options.channelLimits?.() ?? null,
      deliveries: deliveries.map(item => ({ stageId: item.stageId, number: item.number, label: item.label,
        status: item.record?.incomplete ? "delivered_incomplete" : "delivered", deliveredAt: item.record?.deliveredAt ?? null,
        definitionVersion: item.record?.definitionVersion ?? null, releaseFingerprint: item.record?.releaseFingerprint ?? null,
        bodyPath: item.record?.bodyPath ?? null, files: item.record?.files ?? [],
        pdf: this.pdfView(taskId, item),
        /** M13a B3: the manuscript PDF of a manuscript stage whose delivery registered a manuscript; null otherwise. */
        manuscriptPdf: this.manuscriptPdfView(taskId, item, authors?.version ?? null) })),
      files, authors, executionConfig: execution, userTools: tools,
      /**
       * M11a (UI-24, FP-R07): the program runs in flight in this process (their start, deadline, time limit and extensions), for the
       * existing timer and its +30m/+1h controls; empty when none runs. The execution records are served by GET executions.
       */
      programRuns: (this.options.runningPrograms?.(this.root(taskId)) ?? []).map(record => ({ execId: record.execId, stageId: record.operation.stageId ?? null,
        requestedBy: record.requestedBy, entrypoint: record.entrypoint, launchedAt: record.launchedAt, deadlineAt: record.deadlineAt, timeoutMs: record.limits.timeoutMs,
        extensions: record.extensions, recordPath: `run/executions/${record.execId}/record.json` })),
      /** Recent failures of the service's background work for this task (also in run/activity.jsonl). */
      serviceErrors: this.options.recentErrors?.(taskId) ?? [],
      researchState: { researchNote: RESEARCH_NOTE_PATH, revisionRecord: REVISION_RECORD_PATH, userGoal: USER_GOAL_PATH, anchor: await store.exists(ANCHOR_PATH).catch(() => false) ? ANCHOR_PATH : null,
        /** M13a part A (design R6; UI-07's data, the page in part E): the current manuscript as the next request takes it (currentManuscriptView). */
        currentManuscript,
        /** M13a B3 (UI-07's data; decision D29): the manuscript PDF of the current manuscript's stage, or null when there is no current manuscript. */
        currentManuscriptPdf: (() => {
          const item = currentManuscript.stageId ? deliveries.find(delivery => delivery.stageId === currentManuscript.stageId) : undefined;
          return item ? this.manuscriptPdfView(taskId, item, authors?.version ?? null) : null;
        })() },
      /** M13a part D (UI-26's data, the page in part E): the local part of the Final Report (final/), its versions and why none is current yet. */
      localConclusion: await this.localConclusionView(taskId, engine),
      /** M10a (UI-08): the Research Contract body beside the user goal record, once it is delivered; nothing is extracted or compared. */
      rcSideBySide: await this.rcSideBySide(taskId, deliveries),
      /** M10a (UI-09): whether the stage just delivered can be redone now (and why not), a redo still pending, and the redos done. */
      redo: await this.redoView(taskId, engine),
      /** M10a (UI-09): the edit chains of the authoritative files; what a check finds now is reported, never registered here. */
      edits: await editsView(store, engine.position?.delivered ?? []).catch(() => []),
      /** M10a part B (UI-13, UI-15): the linked run this task is (its origin, boundary, inherited stages, limits and consumption), or null. */
      linkedRun: await this.linkedRunView(taskId),
      /** M10a part B (UI-13): the saved stage boundaries a linked run (or a checkpoint ZIP) can start from. */
      boundaries: await linkBoundaries(store).catch(() => []),
      /**
       * M10a part B (charter 9.2, 11): this run's own account; a linked run's account before it is in linkedRun.consumption. M12a part B2:
       * from the same reading as usage (linkedRun.ts consumptionOf), with its cost and active time.
       */
      consumption: { thisRun: "unreadable" in usage ? null : consumptionOf(usage.read) },
      workspacePath: this.root(taskId),
    };
  }

  /**
   * M13a part A (design R4, R6; decisions D2-D5): the current manuscript of the view, by the rule the requests use (researchRecords.ts
   * currentManuscriptOf, tolerant: a record that cannot be read is said so, never shown as an earlier manuscript). Pure read.
   */
  async currentManuscriptView(taskId: string, engine: Pick<EngineView, "position">): Promise<CurrentManuscriptView> {
    const store = this.store(taskId);
    const empty = (note: string): CurrentManuscriptView => ({ stageId: null, stageLabel: null, deliveredAt: null, registeredAs: null, files: [], incomplete: false, note });
    let manuscript: CurrentManuscript;
    try { manuscript = await currentManuscriptOf(store, engine.position?.delivered ?? [], engine.position?.inherited ?? [], { tolerant: true }); }
    catch (error) { return empty(`cannot be determined: ${error instanceof Error ? error.message : String(error)}`); }
    if (manuscript.kind === "undetermined") return empty(`cannot be determined: ${manuscript.path} could not be read (${manuscript.reason})`);
    if (manuscript.kind === "none") {
      if (!manuscript.inheritedStage) return empty("none yet");
      const origin = await readLinkedRun(store).then(record => record?.origin.taskId ?? null, () => null);
      return empty(`inherited manuscript of ${origin ?? "the origin task"} is not the current manuscript`);
    }
    return {
      stageId: manuscript.stageId, stageLabel: stageLabel(manuscript.stageId), deliveredAt: manuscript.deliveredAt, registeredAs: manuscript.registeredAs,
      files: manuscript.files.map(file => {
        const edit = file.lastEdit;
        const changedBy = !edit || edit.kind === "redo_restore" ? null : edit.kind === "external_edit" ? "external" as const : edit.editor === "test-driver" ? "test-driver" as const : "user" as const;
        return { path: file.path, version: edit ? edit.version : 1, changedByUser: changedBy !== null, changedBy, at: edit?.at ?? manuscript.deliveredAt, terminated: file.terminated };
      }),
      incomplete: manuscript.incomplete, note: manuscript.editsUnreadable ? `whether the user changed its files is not known: ${manuscript.editsUnreadable}` : null,
    };
  }

  /**
   * M13a part D (LocalConclusionView): the versions of the local part of the Final Report and the one written for the Final Report delivery
   * the task has now. Pure read: nothing is generated here (the service syncs it after local actions).
   */
  async localConclusionView(taskId: string, engine: Pick<EngineView, "position">): Promise<LocalConclusionView> {
    const store = this.store(taskId);
    let lines: LocalConclusionLine[];
    try { lines = (await readLocalConclusionIndex(store)).lines; }
    catch (error) { return { current: null, versions: [], pendingReason: null, unreadable: `${LOCAL_CONCLUSIONS_INDEX} could not be read (${error instanceof Error ? error.message : String(error)})` }; }
    const own = engine.position?.delivered.includes(FINAL_REPORT_STAGE) ?? false;
    const delivered = own || (engine.position?.inherited ?? []).includes(FINAL_REPORT_STAGE);
    const record = delivered ? await store.readOptionalJson<unknown>(own ? deliveryPaths(FINAL_REPORT_STAGE).delivery : inheritedDeliveryPath(FINAL_REPORT_STAGE)).catch(() => null) : null;
    const delivery = record ? finalReportDeliveryOf(record, !own) : null;
    let redo: { redoId: string; stageId: StageId } | null = null;
    let redoUnreadable = false;
    try { redo = await pendingRedo(store); } catch { redoUnreadable = true; }
    // Review fix (part D minor): a version is said to belong to an earlier delivery only when the records show it: the Final Report's
    // delivery record is readable and names another delivery, or the Final Report is no longer delivered after a completed redo of it
    // (the run state, the redo intent and the redo history all readable, no redo pending). Otherwise (the record cannot be read, a redo
    // is pending) whether it does is not known: earlierDelivery null, and the note says why.
    const redone = engine.position && !delivered && !redo && !redoUnreadable
      ? await readRedoHistory(store).then(history => history.some(line => line.stageId === FINAL_REPORT_STAGE && typeof line.completedAt === "string"), () => null) : null;
    const unknownReason = !engine.position ? "run/state.json cannot be read" : redoUnreadable ? `${REDO_INTENT_PATH} cannot be read`
      : redo ? `the redo of ${stageLabel(redo.stageId)} is pending` : delivered ? "the Final Report's delivery record cannot be read"
        : redone === null ? `${REDO_HISTORY_PATH} cannot be read` : "the Final Report is not delivered, and no completed redo of it is recorded";
    const versions = lines.map(line => {
      const earlierDelivery = delivery ? !sameFinalReportDelivery(line.frDelivery, delivery) : redone === true ? true : null;
      return { n: line.n, path: line.path, sha256: line.sha256, generatedAt: line.generatedAt, trigger: line.trigger, earlierDelivery,
        note: earlierDelivery ? `belongs to an earlier delivery of the Final Report (delivered ${line.frDelivery.deliveredAt}; it was redone since)`
          : earlierDelivery === null ? `whether it belongs to the Final Report delivery the task has now is not known: ${unknownReason}` : null };
    });
    const latest = delivery ? [...lines].reverse().find(line => sameFinalReportDelivery(line.frDelivery, delivery)) : undefined;
    const busy = this.options.pdfBusy?.(this.root(taskId)) ?? false;
    // With a current version, a PDF job of the task still queued or compiling may change its facts: the view says a newer one may follow.
    const pendingReason = latest ? (busy ? `a PDF of this task is compiling; version ${latest.n} may be followed by a newer one when its compiles have ended` : null)
      : !engine.position ? "run/state.json cannot be read, so whether the Final Report is delivered is not known"
      : !delivered ? "the Final Report is not delivered" : redo ? `the redo of ${stageLabel(redo.stageId)} is pending`
        : !delivery ? "the Final Report's delivery record cannot be read" : busy
          ? "a PDF of this task is compiling; the local part is written when its compiles have ended"
          : "not written yet: it is written at the next local action (an operation, the end of a PDF compile, an edit or a restart)";
    return { current: latest ? { n: latest.n, path: latest.path, generatedAt: latest.generatedAt, trigger: latest.trigger } : null, versions, pendingReason, unreadable: null };
  }

  /**
   * M12a part B2 (charter 9.2; design R11, R15, risk 10; decisions D8-D14): the usage of a task and its budget as the engine judges it
   * before a request: the same record reading (budget.ts readUsage, at the prices declared now) and the same judgement (budgetStatus,
   * with the definition's release stages and the run's position), so applies and reason here are what the engine decides for the same
   * records (the release stages are the engine's effective ones, options.reserveReleaseStages). Requests, tokens, cost and active time come from the call and tool-operation records only, never from an estimate; the
   * program runs' time (their execution records) and the manual waits are shown apart and are never a budget. Pure read. The budget is
   * null with budgetUnreadable when control.json cannot be read (the engine then pauses as storage_io before any request).
   */
  async usage(taskId: string, stageId: StageId | null) {
    const store = this.store(taskId);
    const prices = await (this.options.modelPrices?.() ?? Promise.resolve(NO_DECLARED_PRICES));
    const read = await readUsage(store, prices, {
      rescueCallId: taskRuntime(this.root(taskId)).technicalRescueCallId,
      at: this.now(),
    });
    const at = this.now();
    let status: BudgetStatus | null = null;
    let budgetUnreadable: string | null = null;
    try { status = budgetStatus({ control: await readControl(store, at), usage: read, stageId, releaseStages: this.options.reserveReleaseStages ?? RUNTIME_DEFAULTS.budget.reserveReleaseStages, at }); }
    catch (error) { budgetUnreadable = error instanceof Error ? error.message : String(error); }
    // remaining: as the request states it (budget.ts remainingOf; a cost to 10 decimals, M12a review fix batch 1, finding 2).
    const item = (name: BudgetItem, state: BudgetItemStatus) => {
      const { reserve: _reserve, ...judged } = state;
      void _reserve;
      return { ...judged, remaining: remainingOf(name, state) };
    };
    const byItem = <T>(pick: (item: BudgetItem) => T) => Object.fromEntries(BUDGET_ITEMS.map(name => [name, pick(name)])) as Record<BudgetItem, T>;
    const view = {
      schemaVersion: 1 as const, at, stageId,
      calls: read.calls,
      tokens: { ...read.tokens, partial: read.tokens.callsWithoutUsage > 0 },
      cost: { ...read.cost, atDeclaredPrices: true as const, priceProblems: prices.problems },
      time: { ...read.time, programRuns: await this.programRunTimes(taskId) },
      budget: status ? byItem(name => item(name, status![name])) : null,
      reserve: status ? byItem(name => status![name].reserve) : null,
      /** M12a review fix batch 2: the currency the cost budget and the writing reserve of cost are read in, and why one is not applied (budget.ts costValueCurrency). */
      costCurrency: status?.costCurrency ?? null,
      /** The two values of a request's budget block and the reason detail of a budget_reserve wrap-up, as a request prepared now would state them. */
      text: status?.text ?? null,
      reserveDetail: status?.reserveDetail ?? null,
      budgetUnreadable,
    };
    return { view, read, prices };
  }

  /**
   * The running time of the task's program runs (shown apart, never a budget; decision D10): from launch to the end recorded in this
   * process, over the runs that ended; a run still running, one reconciled after a restart (its end was recorded then) or a record that
   * cannot be read is counted as unmeasured. Pure read of run/executions/<execId>/record.json.
   */
  private async programRunTimes(taskId: string): Promise<{ ms: number; runs: number; unmeasured: number }> {
    const store = this.store(taskId);
    const times = { ms: 0, runs: 0, unmeasured: 0 };
    for (const name of (await store.list(EXECUTIONS_DIRECTORY).catch(() => [] as string[])).filter(item => EXEC_ID_PATTERN.test(item))) {
      const record = await store.readOptionalJson<ProgramRunRecord>(executionPaths(name).record).catch(() => "unreadable" as const);
      if (record === null) continue;
      if (record === "unreadable" || typeof record !== "object") { times.unmeasured++; continue; }
      if (!record.launchedAt) continue;
      const elapsed = record.endedAt && !record.reconciledAt ? Date.parse(record.endedAt) - Date.parse(record.launchedAt) : Number.NaN;
      if (Number.isFinite(elapsed) && elapsed >= 0) { times.ms += elapsed; times.runs++; } else times.unmeasured++;
    }
    return times;
  }

  /**
   * M10a part B: a linked run's inheritance (inherited/inheritance.json, read-only) with each inherited stage's reading version
   * (its presentations status, paths mapped into inherited/), or null for a task that is not a linked run. Pure read.
   */
  async linkedRunView(taskId: string) {
    const store = this.store(taskId);
    let record: InheritanceRecord | null;
    try { record = await readLinkedRun(store); }
    catch (error) { return { unreadable: error instanceof Error ? error.message : String(error) }; }
    if (!record) return null;
    const stages = await Promise.all(record.inheritedStages.map(async stage => ({ ...stage, pdf: await this.inheritedPdf(taskId, stage.stageId) })));
    return {
      originTaskId: record.origin.taskId, boundary: record.boundary, createdAt: record.createdAt, cutoff: record.cutoff, historical: HISTORICAL_JUDGEMENT,
      inheritanceList: "inherited/INHERITANCE.md", inheritanceRecord: "inherited/inheritance.json", lineage: "inherited/lineage.json", manifest: "inherited/manifest.json",
      files: record.files, bytes: record.bytes, limits: record.limits, afterBoundary: record.afterBoundary, consumption: record.consumption, newRun: record.newRun, stages,
    };
  }

  /** The reading version of an inherited stage: its status as the origin left it, with its paths in inherited/. Pure read. */
  async inheritedPdf(taskId: string, stageId: StageId): Promise<PdfStageStatus | null> {
    const status = await this.store(taskId).readOptionalJson<PdfStageStatus>(`${inheritedPresentationDirectory(stageId)}/status.json`).catch(() => null);
    return status ? mapStatusPaths(status) : null;
  }

  /** M13a B3: the manuscript PDF of an inherited stage as the origin left it (its manuscript/status.json), its paths in inherited/. Pure read. */
  async inheritedManuscriptPdf(taskId: string, stageId: StageId): Promise<PdfStageStatus | null> {
    const status = await this.store(taskId).readOptionalJson<PdfStageStatus>(`${inheritedPresentationDirectory(stageId)}/manuscript/status.json`);
    return status ? mapStatusPaths(status) : null;
  }

  /** UI-08 (charter 3.2): paths only; the page shows the saved files side by side. Pure read. */
  private async rcSideBySide(taskId: string, deliveries: Awaited<ReturnType<LightweightTasks["deliveries"]>>) {
    const rc = deliveries.find(item => item.stageId === "research_target_contract");
    if (!rc) return null;
    const store = this.store(taskId);
    const current = rc.pdf?.current ?? null;
    return { stageId: rc.stageId, label: rc.label, deliveredAt: rc.record?.deliveredAt ?? null, bodyPath: rc.record?.bodyPath ?? null,
      pdf: current ? { attemptId: current.attemptId, pdfPath: current.pdfPath } : null, userGoalPath: USER_GOAL_PATH,
      anchorPath: await store.exists(ANCHOR_PATH).catch(() => false) ? ANCHOR_PATH : null };
  }

  /**
   * UI-09: the redo of the stage just delivered (redo.ts redoAvailability, the same rule the engine checks under its
   * lease), with the page's own conditions: no operation running and no reading-version compile of that stage in this
   * process. Also a pending redo intent and the redos done (with where each earlier delivery is kept). Pure read.
   */
  private async redoView(taskId: string, engine: EngineView) {
    const store = this.store(taskId);
    const state = await store.readState().catch(() => null);
    const intent = await store.readOptionalJson<RedoIntent>(REDO_INTENT_PATH).catch(() => null);
    const history = await readRedoHistory(store).catch(() => []);
    let availability: { available: boolean; stageId: StageId | null; reason: string } = { available: false, stageId: null, reason: "the run state cannot be read" };
    if (state) {
      try { availability = await redoAvailability(store, new CallRecords(store, () => this.now()), state); }
      catch (error) { availability = { available: false, stageId: state.position.delivered.at(-1) ?? null, reason: `the call records could not be read (${error instanceof Error ? error.message : String(error)})` }; }
    }
    if (availability.available && engine.busy) availability = { ...availability, available: false, reason: "an operation is running; redo when it has finished" };
    const job = availability.stageId ? this.options.pdfJob?.(this.root(taskId), availability.stageId) ?? null : null;
    // M13a B3: the stage's manuscript PDF too (service.ts redo refuses either).
    const manuscriptJob = availability.stageId && !job ? this.options.pdfJob?.(this.root(taskId), availability.stageId, "manuscript") ?? null : null;
    if (availability.available && (job || manuscriptJob)) availability = { ...availability, available: false,
      reason: `the ${job ? "reading version" : "manuscript PDF"} of ${stageLabel(availability.stageId!)} is ${(job ?? manuscriptJob)!.state} now; redo when that compile has ended (no model call)` };
    const done = await Promise.all(history.map(async line => {
      const status = await store.readOptionalJson<PdfStageStatus>(`${line.historyDirectory}/presentations/${deliveryPaths(line.stageId).dir.slice("stages/".length)}/status.json`).catch(() => null);
      const pdf = status?.current?.pdfPath ? `${line.historyDirectory}/${status.current.pdfPath}` : null;
      return { redoId: line.redoId, stageId: line.stageId, label: isStageId(line.stageId) ? stageLabel(line.stageId) : line.stageId, requestedAt: line.requestedAt, completedAt: line.completedAt,
        deliveredAt: line.deliveredAt, historyDirectory: line.historyDirectory, bodyPath: line.deliveryPath.replace(/delivery\.json$/, "body.md"),
        pdfPath: pdf && await store.exists(pdf).catch(() => false) ? pdf : null, supersededCalls: line.supersededCallIds.length };
    }));
    return { ...availability, pending: intent?.status === "pending" ? { redoId: intent.redoId, stageId: intent.stageId, requestedAt: intent.requestedAt } : null, done };
  }

  /**
   * The PDF of a delivered stage for the view: its status, the job this process runs for it, the latest error (a status
   * that cannot be read, or a job that failed before recording an attempt), and a warning when the PDF shown lacks
   * characters no font had a glyph for (M9 F1; queue.ts missingCharacters).
   */
  private pdfView(taskId: string, item: { stageId: StageId; pdf: PdfStageStatus | null; pdfUnreadable: string | null }) {
    const job = this.options.pdfJob?.(this.root(taskId), item.stageId) ?? null;
    const latestAttempt = item.pdf?.attempts.at(-1);
    const serviceError = (this.options.recentErrors?.(taskId) ?? []).filter(error => error.stageId === item.stageId).at(-1);
    // A job failure newer than the latest attempt (the attempt could not be recorded) is the latest error.
    const newer = serviceError && (!latestAttempt || serviceError.at > (latestAttempt.completedAt ?? latestAttempt.startedAt)) ? serviceError.error : null;
    if (item.pdfUnreadable) return { status: "unreadable", current: null, attempts: 0, job, latestError: `The PDF status cannot be read: ${item.pdfUnreadable}`, latestWarning: null };
    if (!item.pdf) return { status: "pending", current: null, attempts: 0, job, latestError: newer, latestWarning: null };
    const current = item.pdf.current;
    const shown = current ? item.pdf.attempts.find(attempt => attempt.attemptId === current.attemptId) : undefined;
    return { status: item.pdf.status, current, attempts: item.pdf.attempts.length, job, latestError: newer ?? latestAttempt?.error ?? null,
      latestWarning: missingCharactersWarning(shown?.missingCharacters) };
  }

  /**
   * M13a B3: the manuscript PDF of a delivered manuscript stage for the view (ManuscriptPdfView), or null when it has none (another
   * stage, or a delivery that registered no manuscript). currentAuthors: the task's author snapshot version now.
   */
  private manuscriptPdfView(taskId: string, item: { stageId: StageId; manuscript: { status: PdfStageStatus | null; unreadable: string | null } | null },
    currentAuthors: number | null): ManuscriptPdfView | null {
    if (!item.manuscript) return null;
    const job = this.options.pdfJob?.(this.root(taskId), item.stageId, "manuscript") ?? null;
    const empty = { current: null, attempts: 0, format: null, mainFile: null, sourceBundle: null, latestWarning: null, authorSnapshot: { used: null, current: currentAuthors, note: null } };
    if (item.manuscript.unreadable) return { stageId: item.stageId, status: "unreadable", job, latestError: `The manuscript PDF status cannot be read: ${item.manuscript.unreadable}`, ...empty };
    const status = item.manuscript.status;
    if (!status) return { stageId: item.stageId, status: "pending", job, latestError: null, ...empty };
    const latest = status.attempts.at(-1) ?? null;
    const shown = (status.current ? status.attempts.find(attempt => attempt.attemptId === status.current!.attemptId) : undefined) ?? latest;
    const used = shown?.format === "markdown" ? shown.authorSnapshot?.version ?? null : null;
    const missing = missingCharactersWarning(shown?.missingCharacters)?.replace("of the stage text", "of the manuscript").replace("the fonts of the reading version", "the fonts of the manuscript PDF")
      .replace("The stage files keep them.", "The manuscript files keep them.") ?? null;
    const warnings = [...missing ? [missing] : [], ...shown?.warnings ?? []];
    return {
      stageId: item.stageId, status: status.status, current: status.current, attempts: status.attempts.length, job, latestError: latest?.error ?? null,
      latestWarning: warnings.length ? warnings.join(" ") : null, format: shown?.format ?? null, mainFile: shown?.mainFile ?? null,
      authorSnapshot: { used, current: currentAuthors, note: used !== null && currentAuthors !== null && used !== currentAuthors
        ? `made with the task's author snapshot version ${used}; the task's author snapshot is now version ${currentAuthors} (regenerate the manuscript PDF to use it)` : null },
      sourceBundle: shown?.sourceDirectory ? `/api/v4/lightweight/tasks/${taskId}/pdf/${item.stageId}/manuscript/${shown.attemptId}/source.zip` : null,
    };
  }

  /** events.jsonl and activity.jsonl as parsed records (unreadable lines counted). Pure read. */
  async events(taskId: string) {
    const store = this.store(taskId);
    const [events, activity] = await Promise.all([readRunRecords<Record<string, unknown>>(store, EVENTS_PATH), readRunRecords<Record<string, unknown>>(store, ACTIVITY_PATH)]);
    return { events: events.records, activity: activity.records, unreadableLines: events.unreadableLines + activity.unreadableLines, countsByClass: countsByClass(events.records) };
  }

  /**
   * The lines of events.jsonl and activity.jsonl a page does not hold yet (M6 review): the records of the
   * complete lines from the given line counts on, with each file's range (from, to, unreadable lines,
   * restarted when the file is now shorter than the count). countsByClass covers the returned events.
   * Pure read.
   */
  async eventsFrom(taskId: string, from: { events: number; activity: number }) {
    const store = this.store(taskId);
    const [events, activity] = await Promise.all([readRunRecordsFrom<Record<string, unknown>>(store, EVENTS_PATH, from.events),
      readRunRecordsFrom<Record<string, unknown>>(store, ACTIVITY_PATH, from.activity)]);
    const range = (part: typeof events) => ({ from: part.from, to: part.to, unreadableLines: part.unreadableLines, restarted: part.restarted });
    return { events: events.records, activity: activity.records, unreadableLines: events.unreadableLines + activity.unreadableLines, countsByClass: countsByClass(events.records),
      range: { events: range(events), activity: range(activity) } };
  }

  /**
   * Every call of the task (calls/<callId>/), for the raw records list (UI-23): stage, purpose, channel,
   * status, finish reason, usage and the sizes of the request and answer files, from meta.json and the
   * files themselves. A record that cannot be read is listed with its problem. Pure read.
   */
  async calls(taskId: string) {
    const store = this.store(taskId);
    const names = (await store.list("calls").catch(() => [] as string[])).filter(name => CALL_ID_PATTERN.test(name));
    const superseded = await supersededCalls(store).catch(() => new Map<string, string>());
    const prices = await (this.options.modelPrices?.() ?? Promise.resolve(NO_DECLARED_PRICES));
    // M12a part B2: a record that is not one this engine wrote has no received time, duration or cost here (budget.ts counts it as not
    // known). M12a review fix batch 9 (finding 28): the received time too (it was read from any meta.json), and such a record is never
    // marked as not sent, since budget.ts counts it as sent; the currency is the declared prices' on every row (the unit of the cost column).
    const valid = (meta: CallMeta | null, callId: string): meta is CallMeta => { try { validateCallMeta(meta, callId); return true; } catch { return false; } };
    const size = async (relative: string) => (await this.taskFileLocation(taskId, relative))?.size ?? null;
    const rows = await Promise.all(names.map(async callId => {
      const paths = callPaths(callId);
      let meta: CallMeta | null = null, problem: string | null = null;
      try { meta = await store.readJson<CallMeta>(paths.meta); } catch (error) { problem = error instanceof Error ? error.message : String(error); }
      const [requestBytes, answerBytes, partialAnswerBytes] = await Promise.all([size(paths.request), size(paths.answer), size(paths.partial)]);
      const written = valid(meta, callId) ? meta : null;
      return {
        callId, stageId: meta?.stageId ?? null, purpose: meta ? meta.plan?.purpose ?? "stage" : null, channel: meta?.channel ?? null, status: meta?.status ?? null,
        model: meta?.model?.id ?? null, preparedAt: meta?.preparedAt ?? null, sentAt: meta?.history?.find(item => item.status === "sent")?.at ?? null,
        finishReason: meta?.receipt?.finishReason ?? null, usage: meta?.receipt?.usage ?? null, requestBytes, answerBytes, partialAnswerBytes,
        // M12a part B2 (design R15): when the answer was received; from sending to the end the engine saw (null: not seen, decision D10);
        // the cost at the prices declared now (null: not an API call that was sent and reported both token counts for a priced model,
        // decisions D12-D14), in the currency of the declared prices; whether the call was never sent (withheld, refused, set aside).
        receivedAt: written?.receipt?.receivedAt ?? null, elapsedMs: written ? callElapsedMs(written) : null,
        cost: written ? callCost(written, prices) : null, currency: prices.currency, notSent: written?.notSent === true,
        wrapUp: meta?.wrapUp ?? null, outcomeDetail: meta?.outcomeDetail ?? null,
        // M10a: a call of a pass a redo replaced (it stays here and counts as a request).
        supersededByRedo: superseded.get(callId) ?? null,
        paths: { request: paths.request, inputs: paths.inputs, meta: paths.meta, answer: answerBytes === null ? null : paths.answer, partialAnswer: partialAnswerBytes === null ? null : paths.partial },
        readable: meta !== null, problem,
      };
    }));
    return rows.sort((a, b) => (a.preparedAt ?? "").localeCompare(b.preparedAt ?? "") || a.callId.localeCompare(b.callId));
  }

  /**
   * Appends a frontend/backend release incompatibility the page saw (plan M6 item 3) to run/events.jsonl as
   * a technical pause of cause identity_mismatch (scope frontend), counted with the technical conditions.
   * Idempotent by recordId (a page that sends the record again after a lost answer adds nothing). The
   * task's state, controls and calls are not touched.
   */
  async recordReleaseMismatch(taskId: string, input: { recordId: string; observedAt: string; source: "write_guard" | "handshake"; pageRelease: string;
    backendRelease: string | null; operation: string | null }): Promise<{ recorded: boolean }> {
    return this.exclusive(taskId, async () => {
      const store = this.store(taskId);
      const { records } = await readRunRecords<Record<string, unknown>>(store, EVENTS_PATH);
      if (records.some(event => event.kind === "technical_pause" && event.recordId === input.recordId)) return { recorded: false };
      const state = await store.readState().catch(() => null);
      const backend = input.backendRelease ? `release ${input.backendRelease.slice(0, 8)}…` : "another release";
      const what = input.source === "handshake" ? "the release handshake failed" : `the write-release guard refused ${input.operation ?? "a write"}`;
      await new RunLog(store, () => this.now()).event({ kind: "technical_pause", class: "technical_condition", cause: "identity_mismatch", scope: "frontend", source: input.source,
        recordId: input.recordId, observedAt: input.observedAt, stageId: state?.position.stageId ?? null,
        detail: `The page (release ${input.pageRelease.slice(0, 8)}…) and the backend (${backend}) did not match at ${input.observedAt}: ${what}. `
          + "Nothing was changed in this task; the page recorded it with the next request the backend accepted." });
      return { recorded: true };
    });
  }

  /**
   * An existing regular file of the task: its task-relative path, verified absolute path and size, or
   * null. Lock and temporary files are excluded by their real names on disk (any case, any short name).
   */
  async taskFileLocation(taskId: string, relative: unknown): Promise<{ path: string; absolutePath: string; size: number } | null> {
    if (typeof relative !== "string") return null;
    let normalized: string;
    try { normalized = normalizeTaskPath(relative); } catch { return null; }
    // Lock and temporary files of the store are never served, by the tools' rule (isEngineInternalPath; M7 review):
    // the lock and its claims at the task root, a temporary file of an atomic write (.<name>.<uuid>.tmp) anywhere,
    // compared by the real, long names whatever the case. A task file whose name merely looks like one (an upload
    // named .engine-lock-notes.txt or draft.tmp) is served like any other, as the tools read it.
    if (isEngineInternalPath(normalized.split("/"))) return null;
    const kind = await this.store(taskId).pathKind(normalized).catch(() => "missing");
    if (kind !== "file") return null;
    const root = this.root(taskId);
    const absolutePath = path.join(root, ...normalized.split("/"));
    try {
      const real = path.relative(await realpathNative(root), await realpathNative(absolutePath));
      if (!real || real.startsWith("..") || path.isAbsolute(real) || isEngineInternalPath(real.split(path.sep))) return null;
      return { path: normalized, absolutePath, size: (await fs.lstat(absolutePath)).size };
    } catch { return null; }
  }

  /**
   * Derived presentation JSON of a delivered stage (plan M5 item 3): generated from the stage body and
   * the local records, for the stage's primary artifact identity (the navigator stage). It carries no
   * legacy session fields, acceptance marks or protocol identities; checksums are those of real files.
   */
  async stagePresentation(taskId: string, stageId: string) {
    if (!isStageId(stageId)) return null;
    const store = this.store(taskId);
    const state = await store.readState().catch(() => null);
    // M10a part B: an inherited stage of a linked run is presented from inherited/ (its record's paths mapped there), as a historical delivery.
    const inherited = state?.position.inherited?.includes(stageId) ?? false;
    const saved = await store.readOptionalJson<DeliveryRecord>(inherited ? inheritedDeliveryPath(stageId) : deliveryPaths(stageId).delivery).catch(() => null);
    const record = saved && inherited ? { ...saved, bodyPath: inheritedPath(saved.bodyPath), files: saved.files.map(inheritedPath), manuscriptFiles: (saved.manuscriptFiles ?? []).map(inheritedPath),
      researchNote: { ...saved.researchNote, path: inheritedPath(saved.researchNote.path) },
      issuesAndRevisions: { ...saved.issuesAndRevisions, path: saved.issuesAndRevisions.path ? inheritedPath(saved.issuesAndRevisions.path) : null } } : saved;
    if (!record || !(state?.position.delivered.includes(stageId) || inherited)) return null;
    const read = async (relative: string | null) => relative ? await store.readText(relative).catch(() => null) : null;
    const describe = async (relative: string) => {
      const location = await this.taskFileLocation(taskId, relative);
      const digest = location ? await fileDigest(location.absolutePath) : null;
      return { path: relative, name: relative.split("/").at(-1)!, bytes: digest?.bytes ?? null, sha256: digest?.sha256 ?? null,
        manuscript: (record.manuscriptFiles ?? []).includes(relative) };
    };
    const pdf = inherited ? await this.inheritedPdf(taskId, stageId) : await readPdfStatus(store, stageId).catch(() => null);
    const stage = LIGHTWEIGHT_STAGES[stageIndex(stageId)];
    const current = pdf?.current ? pdf.attempts.find(attempt => attempt.attemptId === pdf.current!.attemptId) ?? null : null;
    return {
      schemaVersion: "autophysicist-lightweight-stage-presentation-v1",
      derivedFrom: [inherited ? inheritedDeliveryPath(stageId) : deliveryPaths(stageId).delivery, record.bodyPath, ...(record.issuesAndRevisions.path ? [record.issuesAndRevisions.path] : [])],
      notice: inherited
        ? `Derived for display from the files this linked run inherited (read-only, in inherited/). The stage was not delivered in this run; its content is a ${HISTORICAL_JUDGEMENT}.`
        : "Derived from the stage body and local records for display. It is not a scientific status: delivered means the stage's files were saved, not that its content holds.",
      ...(inherited ? { inherited: { status: HISTORICAL_JUDGEMENT } } : {}),
      taskId, flowId: LIGHTWEIGHT_FLOW_ID,
      stage: { id: stage.id, number: stageIndex(stageId) + 1, label: stage.label, phase: stage.phase },
      primaryArtifact: { identity: stage.id, label: stage.label, kind: "stage_body", format: "markdown", path: record.bodyPath,
        // The existing interface's primary artifact kinds of this navigator stage (shared/release-capabilities.json), for adapters that look cards up by kind.
        legacyArtifactKinds: (await artifactKindsByStage())?.get(stage.id) ?? null },
      /**
       * The formats of the stage for the existing cards: the body is plain text (MD, and the same bytes
       * serve as TXT), the reading version's TeX and PDF (the current attempt), and this derived JSON.
       */
      formats: {
        markdown: { path: record.bodyPath },
        text: { path: record.bodyPath, note: "The stage body is plain text; its text version is the same file." },
        tex: current?.texPath ? { path: current.texPath, attemptId: current.attemptId } : null,
        pdf: current?.pdfPath ? { path: current.pdfPath, attemptId: current.attemptId } : null,
        json: { route: `/api/v4/lightweight/tasks/${taskId}/stages/${stage.id}` },
      },
      delivery: { deliveredAt: record.deliveredAt, incomplete: record.incomplete, author: record.author, model: record.model,
        definitionVersion: record.definitionVersion, releaseFingerprint: record.releaseFingerprint, callIds: record.callIds, stageCallIds: record.stageCallIds ?? record.callIds,
        localNotes: record.localNotes },
      body: { path: record.bodyPath, text: await read(record.bodyPath) },
      researchNote: { givenSeparately: record.researchNote.givenSeparately, path: record.researchNote.path },
      issuesAndRevisions: { givenSeparately: record.issuesAndRevisions.givenSeparately, path: record.issuesAndRevisions.path, text: await read(record.issuesAndRevisions.path) },
      files: await Promise.all(record.files.map(describe)),
      pdf: pdf ? { status: pdf.status, current: pdf.current, attempts: pdf.attempts } : { status: "pending", current: null, attempts: [] },
    };
  }
}

/** A reading-version status with every path (fields named ...Path) mapped into inherited/ (an inherited stage of a linked run). */
function mapStatusPaths(status: PdfStageStatus): PdfStageStatus {
  const map = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(map);
    if (!value || typeof value !== "object") return value;
    // M13a B3: a manuscript PDF attempt's sourceDirectory too.
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, (/Path$/.test(key) || key === "sourceDirectory") && typeof item === "string" ? inheritedPath(item) : map(item)]));
  };
  return map(status) as PdfStageStatus;
}
