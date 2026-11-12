// Records of tool rounds and tool operations (implementation plan M3 items 3-6). A tool round is the
// answer of one call; its records live in that call's directory:
//   calls/<callId>/tool-round.json   the checked entries (executable, rejected, adjusted), written once
//   calls/<callId>/outside-text.md   the answer's text outside its tool request blocks, returned with the next request
//   calls/<callId>/ops/NN.json       one operation: prepared -> running -> result_saved
// An operation found running after a restart has no result: it is saved as interrupted and returned to
// the model with whatever it produced; it is never run again automatically and the round is not counted again.
import type { ProgramRunRecord } from "./executionRecords.js";
import type { CheckedEntry, ToolName } from "./toolRequests.js";
import type { StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";

export function toolRoundPaths(callId: string) {
  const dir = `calls/${callId}`;
  return { dir, round: `${dir}/tool-round.json`, outside: `${dir}/outside-text.md`, op: (position: number) => `${dir}/ops/${String(position).padStart(2, "0")}.json` };
}

export interface ToolRoundRecord {
  schemaVersion: 1;
  callId: string;
  stageId: StageId;
  /** Calls whose answers were joined into this round's answer (continuations). */
  segments: string[];
  at: string;
  /** How each tool request block was read (toolRequests.ts ToolBlockForm; "+repaired" when quotes or commas outside strings were read leniently). */
  blockForms: string[];
  /** Blocks (numbered from 1) that held text not read as a request, verbatim: returned with the next request, never executed. */
  blocksWithText?: { block: number; text: string }[];
  entries: CheckedEntry[];
  outsidePath: string;
  /** Tools offered in the request this round answers. */
  offeredTools: ToolName[];
  /** Notes of the splitter about this answer (for example several tool request blocks taken together). */
  notes: { kind: string; text: string }[];
}

export const TOOL_OP_STATUSES = ["prepared", "running", "result_saved"] as const;
export type ToolOpStatus = typeof TOOL_OP_STATUSES[number];

/**
 * completed, failed, interrupted, not_obtained (M7): an external source could not be obtained (a
 * rate limit, a missing source, a service that stayed unavailable after the bounded backoff). The
 * actual responses are kept and the model continues with what it has; nothing pauses (charter 7, 7.1).
 * cancelled (M11a): the user paused, stopped or cancelled the run while a program ran (or before it
 * started); the program's process tree was ended and what it wrote up to then is the result.
 */
export const TOOL_OUTCOMES = ["completed", "failed", "interrupted", "not_obtained", "cancelled"] as const;
export type ToolOutcome = typeof TOOL_OUTCOMES[number];

export interface ToolResult {
  outcome: ToolOutcome;
  /** What happened, in plain words; a failure is reported to the model, never a pause. */
  summary: string;
  /**
   * Text output (file content, listing, stdout) as produced. The engine saves it as its own file
   * beside the operation record (outputPath) so a later request can give it by path and the model can
   * read it with read_file (M7; records written before M7 keep it here).
   */
  output?: string;
  /** Task-relative files the operation produced or changed. */
  files?: string[];
  /** M7: the saved output (calls/<callId>/ops/NN.output.txt), its size and sha256; set by the engine, never by an executor. */
  outputPath?: string;
  outputBytes?: number;
  outputSha256?: string;
  /**
   * M7: the registered safety limits (check registry entries of kind limit) that shaped this result, by checkId; from definition
   * 0.6.0 (M11a) also a registered rewrite of the request that the executor applied (inspire-citation-by-record).
   */
  limits?: string[];
}

export interface ToolOpRecord {
  schemaVersion: 1;
  opId: string;
  callId: string;
  stageId: StageId;
  position: number;
  tool: ToolName;
  params: Record<string, unknown>;
  status: ToolOpStatus;
  history: { status: ToolOpStatus; at: string }[];
  result?: ToolResult;
  /**
   * M12a part B (decision D10): when the engine saw the operation return its result in this process, written with the result. An
   * operation found running after a restart (reconciled or returned as interrupted), or recorded before M12a, has none: its active
   * time is not known (budget.ts).
   */
  endedAt?: string;
}

export interface ToolOperation {
  opId: string;
  callId: string;
  stageId: StageId;
  position: number;
  tool: ToolName;
  params: Record<string, unknown>;
  /** Absolute task directory; operations stay inside it. */
  taskRoot: string;
  /** Aborted when the user stops the run. */
  signal: AbortSignal;
  /** M7: who asked for the operation: an entry of a model tool request (the engine), or the user by hand (the service's tools route). Absent: model. */
  requestedBy?: "model" | "user";
}

/**
 * Executes tool operations. The source tools (M7, tools/sources.ts) and program execution (M11a, tools/python.ts) are
 * the real executors (tools/composite.ts joins them); tests drive scripted ones. tools: the tools this executor can
 * carry out; a request offers only these (absent: every tool of the catalogue, as a scripted executor answers all).
 */
export interface ToolExecutor {
  readonly tools?: readonly ToolName[];
  execute(operation: ToolOperation): Promise<ToolResult>;
  /**
   * M11a: an operation found running after a restart, before it is recorded as interrupted: the executor checks its own
   * records (program execution: the execution record, the process and the output on disk) and returns the operation's
   * result (a run that had ended is registered as usual; any other is interrupted with its output so far), or null when it
   * keeps no record of such operations. It never starts the operation again.
   */
  reconcile?(operation: ToolOperation): Promise<ToolResult | null>;
  /** M11a: what the task's configuration sets for a tool (program execution: interpreter and limits), stated with that tool in the capability text. */
  capabilityNotes?(taskRoot: string): Promise<Partial<Record<ToolName, string>>>;
  /**
   * M11a: before each request of the task, the executor writes the records it could not write earlier (program execution: a run's
   * final record, its program-output registrations). Never throws; never runs an operation.
   */
  settleRecords?(taskRoot: string): Promise<void>;
  /**
   * M12a review (finding 15): the final records of ended program runs the executor still holds because it could not write them
   * (settleRecords tried again); the request materials give such a run from its final record, since the record on disk has no end
   * yet. Read only; never throws.
   */
  heldExecutionRecords?(taskRoot: string): Promise<readonly ProgramRunRecord[]>;
}

/**
 * M11a: how long the executor waits, after a pause, a stop, a time limit or an output limit, for a program run to end once its
 * process tree is terminated; a run not seen to end by then is returned with its end not confirmed (a program run is ended on
 * a pause too; any other tool only on a stop, within the stop grace period).
 */
export const PROGRAM_TERMINATION_WAIT_MS = 10_000;
/**
 * M11a: the bound of terminating a program's process tree (taskkill /T /F on Windows is waited for at most this long,
 * tools/python.ts terminateProcessTree); the executor's PROGRAM_TERMINATION_WAIT_MS starts after it.
 */
export const PROGRAM_TREE_KILL_WAIT_MS = 10_000;
/**
 * M11a: after the process tree is terminated and its end confirmed or not, the time left for the executor to record the run's
 * end (its output, the files it produced with their registration, the final execution record) within the wait below.
 */
export const PROGRAM_RECORDING_MARGIN_MS = 10_000;
/**
 * M11a (charter 9.3: a wait is longer than what it wraps): how long the engine and the service's user tool request wait for a
 * program run they aborted to be returned by its executor: the executor's bounded end (the tree termination, then the wait
 * for the end) plus the recording margin, and never less than the stop grace period. (M11a review finding: it was 10 s + 2 s,
 * which left out the tree termination's own 10 s, so after a slow taskkill the engine gave up on a run the executor then
 * recorded as user cancelled, with its files registered as program output.)
 */
export function programStopGraceMs(stopGraceMs: number): number {
  return Math.max(stopGraceMs, PROGRAM_TREE_KILL_WAIT_MS + PROGRAM_TERMINATION_WAIT_MS + PROGRAM_RECORDING_MARGIN_MS);
}

/** The abort reason the engine gives an operation it ends for a user control (M11a): the executor names it in its result. */
export function userControlAbort(request: "pause" | "stop"): Error {
  return Object.assign(new Error(request === "pause" ? "The user paused the run." : "The user stopped the run."), { userControl: request });
}
/** The user control an abort reason names, if any. */
export function userControlOf(reason: unknown): "pause" | "stop" | null {
  const value = (reason as { userControl?: unknown } | null | undefined)?.userControl;
  return value === "pause" || value === "stop" ? value : null;
}

/** calls/<callId>/ops/NN.output.txt: the output of an operation, saved as a file of its own (M7). */
export const toolOutputPath = (callId: string, position: number) => `${toolRoundPaths(callId).op(position).replace(/\.json$/, "")}.output.txt`;

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export async function readToolRound(store: FileRunStore, callId: string): Promise<ToolRoundRecord | null> {
  const relative = toolRoundPaths(callId).round;
  const value = await store.readOptionalJson<ToolRoundRecord>(relative);
  if (value === null) return null;
  if (!isRecord(value) || value.schemaVersion !== 1 || value.callId !== callId || !Array.isArray(value.entries))
    throw new StorageIoError("read", relative, new Error("tool-round.json is not a valid tool round record."));
  return value;
}

export async function readToolOp(store: FileRunStore, callId: string, position: number): Promise<ToolOpRecord | null> {
  const relative = toolRoundPaths(callId).op(position);
  const value = await store.readOptionalJson<ToolOpRecord>(relative);
  if (value === null) return null;
  if (!isRecord(value) || value.schemaVersion !== 1 || !(TOOL_OP_STATUSES as readonly unknown[]).includes(value.status) || (value.status === "result_saved" && !isRecord(value.result)))
    throw new StorageIoError("read", relative, new Error("the tool operation record is not valid."));
  return value;
}

export async function writeToolOp(store: FileRunStore, op: ToolOpRecord, status: ToolOpStatus, at: string, result?: ToolResult): Promise<ToolOpRecord> {
  const next: ToolOpRecord = { ...op, status, history: op.status === status && op.history.length ? op.history : [...op.history, { status, at }], ...(result ? { result } : {}) };
  await store.writeJson(toolRoundPaths(op.callId).op(op.position), next);
  return next;
}

/** An executor's answer, checked: anything that is not a result is reported as a failed operation. */
export function checkedResult(value: unknown): ToolResult {
  if (isRecord(value) && (TOOL_OUTCOMES as readonly unknown[]).includes(value.outcome) && typeof value.summary === "string"
    && (value.output === undefined || typeof value.output === "string") && (value.files === undefined || (Array.isArray(value.files) && value.files.every(file => typeof file === "string"))))
    return { outcome: value.outcome as ToolResult["outcome"], summary: value.summary, ...(value.output !== undefined ? { output: value.output as string } : {}), ...(value.files ? { files: value.files as string[] } : {}),
      ...(Array.isArray(value.limits) && value.limits.length && value.limits.every(limit => typeof limit === "string") ? { limits: [...value.limits as string[]] } : {}) };
  return { outcome: "failed", summary: "The tool executor returned something that is not a tool result; the operation is reported as failed." };
}
