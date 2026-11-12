// Program execution of the lightweight flow (implementation plan M11a item 1; charter 3.1, 6, 7, 7.1, 8, 9.3).
// Based on the Python runtime of the v5 reference (its server/src/v5/toolExecution.ts: the execution
// record written before the process starts, logs on disk, produced files found by comparing the working directory
// before and after, process-tree termination, no relaunch after an interruption) with the v4 wrapper of
// server/src/v4/execution.ts (the interpreter in isolated mode with -I -B -X utf8 and a runpy wrapper, an environment
// that inherits only SYSTEMROOT and WINDIR, and taskkill /T /F for the process tree). The v4 execution service itself is
// not used (implementation plan M11a item 1): it binds executions to v4- sessions and the program-execution stage and
// allows two attempts per package.
//
//   - A run is one tool operation (tool python, from a model tool request or a user tool request). Any stage may run
//     programs; the number of runs is bounded only by the stage's supplementary rounds (charter 6).
//   - The working directory is the task's working/ directory or the directory the execution configuration names inside
//     it, checked on disk (links and junctions resolved) before every run; the entrypoint is a .py file of this task.
//   - The record run/executions/<execId>/record.json is written before the process starts (status starting), again once
//     it runs (running, its process id and deadline) and when it ends (the final status, exit code, output sizes and the
//     files it produced). Standard output and standard error come through pipes and are written to files beside it chunk
//     by chunk as they arrive (output on disk, also while it runs), never more than the output limit of both together
//     (M11a review, chunk 5, as the v4 and v5 references keep only a bounded prefix); the runpy wrapper writes exit.json
//     when the program ends by itself.
//   - A time limit (the configured program time limit, or a shorter one the request names), an output limit (standard
//     output and standard error together; check registry python-output-limit), a pause or a stop, or the user's cancel
//     end the whole process tree (taskkill /T /F on Windows, the process group elsewhere) and the operation returns what
//     the program wrote up to then. None of these, nor a non-zero exit, nor a configuration that does not allow a start,
//     pauses the run: each is the operation's result, returned to the model (charter 7, 7.1). The same holds when a file of
//     the run itself cannot be written or read before the start (its record, its output files, the execution
//     configuration): these are the tool's own files (implementation log, M7 review batch 1, decisions R1/R2), and the
//     result says that the cause is local storage, not the program (M11a review, chunk 5).
//   - Disk protection while it runs (M11a review, chunk 6; charter 9.3; the live workspace inventory of the v4 execution):
//     the files it writes in its working directory and its local directories are measured while it runs, and the run is
//     ended like at the output limit when they add more than WORKING_BYTES_LIMIT bytes or WORKING_FILES_LIMIT new files, or
//     when the free space on the task's disk falls below FREE_SPACE_FLOOR_BYTES (a run is not started then). The files stay.
//   - The runs of one task do not overlap (M11a review, chunk 6): a run requested while another run of the task is between
//     its start and its end in this process is not started, so that the files each run wrote are registered as its own.
//   - Files the run created or changed in the working directory are registered as program output (run/files.jsonl,
//     provenance.ts) linked to the execution record; a file whose bytes are those of its registration in use keeps that
//     registration (M11a review, chunk 6: bytes a run left as they were do not change their origin class). The result says
//     which registered bytes the run replaced and where those bytes are kept, and which files of the working directory it removed.
//   - Earlier programs and earlier results are kept (implementation plan M12a item 1; decisions D5, D6): before the start, a copy
//     of the script beside the record (source/<its task path>, entrypointCopy; a copy that cannot be kept means the run is not
//     started, like a record that cannot be written, and so does, since the M12a review (finding 17), a script larger than
//     REGISTER_FILE_BYTES or a copy that would leave less than FREE_SPACE_FLOOR_BYTES free on the task's disk); at the end, a copy of the bytes the run left in each file it registered
//     (outputs/<its task path>, produced[].keptAt), from the bytes read for the registration. No copy is kept when the free space
//     on the task's disk would fall below FREE_SPACE_FLOOR_BYTES or a copy cannot be written: the record says why (notKept) and
//     nothing pauses. Files of other origins that a run replaces are not copied (write_file keeps the versions it replaces
//     itself), nor the modules a script imports.
//   - After the final record, a receipt (receipt.md; decision D4): what the result said and a table of the files the run produced
//     (path, bytes, sha256, registration, the copy kept) and of those it removed, facts only, without the absolute paths of this
//     machine. A receipt that cannot be written, or whose record was written again later (a registration written late, a held
//     record), is written before the task's next request (settleRecords); a restart that finds it missing or out of date writes it
//     (out of date: it does not name the sha256 of its record as the record is now; M12a review, finding 22: never because the
//     task's directory changed, which the text made again depends on).
//   - The text of a result is given without the absolute paths of this machine, as in the receipt (M12a part A second review,
//     finding 2; ProgramRun.given): the record keeps the text as it was, and the program's own output is given as it wrote it.
//   - After a restart, an operation found running is reconciled with its record (reconcile): a run whose program had
//     ended is registered as usual; any other is returned as interrupted with the output it wrote so far. A run is never
//     started again automatically. The runs no engine operation reconciles (a user's run; a model's run whose operation
//     result was saved before its end was recorded) are reconciled the same way by the service's startup scan
//     (reconcileLeftRuns; M11a review, chunk 4).
// This is mechanical execution on the local machine, not a sandbox (charter 9.3): the program can read and write
// anywhere the backend user can; unattended runs of untrusted code need separate isolation.
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, promises as fs, realpath as realpathCallback, writeSync } from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import { limitApplied, type AppliedLimit } from "../checkRegistry.js";
import { readExecutionConfigStrict, WORKING_DIRECTORY } from "../executionConfig.js";
import { BEFORE_COPIES, EXEC_ID_PATTERN, EXECUTIONS_DIRECTORY, execIdOfRecordPath, executionPaths, outputCopyPath, programReproductionLines, sourceCopyPath, withoutAbsoluteArgumentPaths, withoutAbsolutePaths, type ProducedFile } from "../executionRecords.js";
import { RecordNotWritten, registerFiles, registerProgramOutput, writeHeldRecords, type Registration } from "../provenance.js";
import { isStageId, stageIndex, stageLabel } from "../stages.js";
import { FileRunStore, jsonFileText, StorageIoError, type StoreOptions } from "../store.js";
import { checkToolPath, isEngineInternalPath, type ToolName } from "../toolRequests.js";
import { PROGRAM_TERMINATION_WAIT_MS, PROGRAM_TREE_KILL_WAIT_MS, toolRoundPaths, userControlOf, type ToolExecutor, type ToolOperation, type ToolResult } from "../toolRounds.js";
import { readFileRegistry, type RegisteredFile } from "../userFiles.js";

export const PYTHON_TOOL_NAMES: readonly ToolName[] = Object.freeze(["python"]);
// The record paths (and, from M12a part A, the produced-file entry and the copy paths) live in executionRecords.ts (the request
// materials read the records without importing this executor).
export { EXEC_ID_PATTERN, EXECUTIONS_DIRECTORY, executionPaths, outputCopyPath, sourceCopyPath, withoutAbsolutePaths };
export type { ProducedFile };
/** The interpreter options of the v4 wrapper (server/src/v4/execution.ts), and -u so that output written before an interruption is on disk. */
export const PYTHON_FLAGS = Object.freeze(["-I", "-B", "-X", "utf8", "-u"]);
/** The only variables taken from the backend's environment (server/src/v4/execution.ts: the operating system's loader identity). */
export const INHERITED_ENVIRONMENT = Object.freeze(["SYSTEMROOT", "WINDIR"]);
/** Per-run directories for the program's home, temporary and configuration files (outside the working directory). */
export const LOCAL_DIRECTORY_VARIABLES = Object.freeze(["HOME", "USERPROFILE", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "MPLCONFIGDIR"]);
export const FIXED_ENVIRONMENT = Object.freeze({ MPLBACKEND: "Agg" });
/**
 * On Windows, libuv copies these variables from the backend's environment into a child's environment that lacks them
 * (process.c required_vars; so did the v4 execution, which passed only SYSTEMROOT and WINDIR). They are given empty here,
 * so no value of the backend's environment other than SYSTEMROOT and WINDIR reaches the program (M11a finding).
 */
export const BLANKED_ON_WINDOWS = Object.freeze(["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "USERDOMAIN", "USERNAME"]);
/** New starts use one exclusive task-owned directory. Record/output/source paths
 * stay unchanged; the legacy environment location remains a recovery option. */
export function compactExecutionEnvironmentPath(execId: string): string {
  if (typeof execId !== "string" || !EXEC_ID_PATTERN.test(execId)) throw new TypeError("Invalid execution id for its local environment.");
  return `run/env/${createHash("sha256").update(execId, "utf8").digest("hex").slice(0, 16)}`;
}
/** A saved record can select ONLY its own original or deterministic new path.
 * Missing fields in historical records keep the original location. */
export function recordedExecutionEnvironmentPath(execId: string, recorded: unknown): string | null {
  if (typeof execId !== "string" || !EXEC_ID_PATTERN.test(execId)) return null;
  const legacy = executionPaths(execId).env;
  return recorded === undefined || recorded === legacy ? legacy : recorded === compactExecutionEnvironmentPath(execId) ? recorded : null;
}
/** Windows consumers of HOME/TEMP may still use the legacy MAX_PATH bound.
 * This is a startup refusal, never a shortened shared directory or a retry. */
export const WINDOWS_LOCAL_ENVIRONMENT_MAX_CHARACTERS = 259;
export function executionEnvironmentPathTooLong(absolute: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" && absolute.length > WINDOWS_LOCAL_ENVIRONMENT_MAX_CHARACTERS;
}
const sameEnvironmentPath = (a: string, b: string) => process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
async function plainEnvironmentDirectory(directory: string): Promise<void> {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || !sameEnvironmentPath(await realpathNative(directory), directory))
    throw new Error("An execution local-directory ancestor is redirected or is not a plain directory.");
}
/** An observed path fence, not an OS lease. No existing leaf is reused. */
async function createExecutionEnvironment(root: string, relative: string): Promise<void> {
  await plainEnvironmentDirectory(root);
  for (const component of ["run", "run/env"]) {
    const directory = path.join(root, ...component.split("/"));
    try { await fs.lstat(directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; await fs.mkdir(directory); }
    await plainEnvironmentDirectory(directory);
  }
  const directory = path.join(root, ...relative.split("/"));
  await fs.mkdir(directory); // Exclusive ownership, including SHA-prefix collisions.
  await plainEnvironmentDirectory(directory);
}
/** Recovery may find no local files, but never follows a redirected saved root. */
async function checkRecordedEnvironment(root: string, relative: string): Promise<void> {
  await plainEnvironmentDirectory(root);
  let directory = root;
  for (const component of relative.split("/")) {
    directory = path.join(directory, component);
    try { await fs.lstat(directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
    await plainEnvironmentDirectory(directory);
  }
}
/**
 * The runpy wrapper (v4 execution.ts WRAPPER, extended): runs the entrypoint as __main__ with its directory first on
 * sys.path and writes exit.json (the exit code and how the program ended) when it ends by itself, so that a run whose
 * program ended while the engine was stopped is registered as completed after a restart. On Windows it first puts its own
 * process in a new job object that ends every process in it when its last handle closes (JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
 * no breakaway): the processes the program starts end when the program ends, however it ends (by itself, by taskkill, or
 * with a backend that died), so none is left running (M11a finding: taskkill /T reaches a child only while its parent lives,
 * and the backend's own job lets a program's children break away). exit.json says whether the job could be made (job).
 * Arguments: exit.json, the entrypoint, then the program's own arguments.
 */
export const RUNPY_WRAPPER = [
  "import os,sys,json,runpy,traceback",
  "g=0",
  "if os.name=='nt':",
  " try:",
  "  import ctypes",
  "  from ctypes import wintypes as w",
  "  K=ctypes.WinDLL('kernel32')",
  "  K.CreateJobObjectW.restype=w.HANDLE;K.CreateJobObjectW.argtypes=[ctypes.c_void_p,w.LPCWSTR]",
  "  K.SetInformationJobObject.argtypes=[w.HANDLE,ctypes.c_int,ctypes.c_void_p,w.DWORD];K.AssignProcessToJobObject.argtypes=[w.HANDLE,w.HANDLE];K.GetCurrentProcess.restype=w.HANDLE",
  "  class B(ctypes.Structure):_fields_=[('u',ctypes.c_int64),('v',ctypes.c_int64),('f',w.DWORD),('n1',ctypes.c_size_t),('n2',ctypes.c_size_t),('n3',w.DWORD),('n4',ctypes.c_size_t),('n5',w.DWORD),('n6',w.DWORD)]",
  "  class X(ctypes.Structure):_fields_=[('b',B),('io',ctypes.c_uint64*6),('m1',ctypes.c_size_t),('m2',ctypes.c_size_t),('m3',ctypes.c_size_t),('m4',ctypes.c_size_t)]",
  "  x=X();x.b.f=0x2000;J=K.CreateJobObjectW(None,None)",
  "  g=int(bool(J) and bool(K.SetInformationJobObject(J,9,ctypes.byref(x),ctypes.sizeof(x))) and bool(K.AssignProcessToJobObject(J,K.GetCurrentProcess())))",
  " except Exception:",
  "  g=0",
  "m=sys.argv[1];p=os.path.abspath(sys.argv[2]);sys.path.insert(0,os.path.dirname(p));sys.argv=sys.argv[2:];c=0;h='returned'",
  "try:",
  " runpy.run_path(p,run_name='__main__')",
  "except SystemExit as e:",
  " h='exit';c=e.code if isinstance(e.code,int) else (0 if e.code is None else 1)",
  " if not isinstance(e.code,(int,type(None))):print(e.code,file=sys.stderr)",
  "except BaseException:",
  " h='exception';c=1;traceback.print_exc()",
  "try:",
  " sys.stdout.flush();sys.stderr.flush()",
  "except BaseException:",
  " pass",
  "t=m+'.tmp'",
  "with open(t,'w',encoding='utf-8') as f:json.dump({'exitCode':c,'how':h,'job':g},f)",
  "os.replace(t,m)",
  "sys.exit(c)",
].join("\n");
/** The sha256 of the wrapper, recorded with each run (computed when a record is made: modules run no code on import, FP-E05). */
const wrapperSha256 = () => createHash("sha256").update(RUNPY_WRAPPER, "utf8").digest("hex");
/** How often a running program's deadline and cancellation are checked (the output limit is kept as the output arrives). */
const POLL_MS = 100;
/**
 * How often, at most, the disk protection measures a running program's writes (M11a review, chunk 6; the v4 execution's live
 * inventory ran every 50 ms): a program writing at disk speed goes past a bound by what it writes until the check and the
 * process-tree termination catch it (a few hundred MB at several GB/s; V2 records it). A check waits for the one before it, and
 * the next starts no sooner than twice the last one's duration after it, so a large working directory is not walked without pause.
 */
const DISK_CHECK_MS = 50;
/**
 * How long, after the program's process exited, its standard output and standard error may stay open before the run ends
 * without them (M11a review, chunk 5): a process the program started that left its process tree can hold the pipes open
 * forever (render/compile.ts ends a compile pass the same way). What arrives after that is not saved, and the result says so.
 */
export const OUTPUT_DRAIN_MS = 2_000;
/** Said of a run that was not started because a file of the run itself could not be written or read (charter 7: not a scientific negative). */
export const LOCAL_STORAGE_NOTE = "This is a failure of local storage on this machine, not a result of the program or of the research; the run can be requested again.";
/** Bounds of the working-directory inventory and of the files registered per run (disk and memory protection; python-output-limit). */
export const INVENTORY_LIMIT = 5000;
const INVENTORY_DEPTH = 24;
export const REGISTER_FILE_LIMIT = 500;
export const REGISTER_FILE_BYTES = 64 * 1024 * 1024;
const REGISTER_TOTAL_BYTES = 256 * 1024 * 1024;
/**
 * Disk protection while a program runs (M11a review, chunk 6; charter 9.3 "输出大小与磁盘保护"; the live workspace inventory
 * of server/src/v4/execution.ts, which ends a run whose workspace output exceeds its byte or file limit): what a run adds to
 * its working directory and its local directories (run/executions/<execId>/env/) is measured while it runs (new files whole,
 * changed files by what they grew), and the run is ended (its process tree; python-output-limit) when it adds more than
 * WORKING_BYTES_LIMIT bytes or creates more than WORKING_FILES_LIMIT files there, or when the free space on the disk that
 * holds the task falls below FREE_SPACE_FLOOR_BYTES (the engine's own records need room; a run is not started then). The
 * files stay where they are. Fixed bounds like the registration bounds above (runtime-defaults.md), not research settings.
 */
export const WORKING_BYTES_LIMIT = 1024 * 1024 * 1024;
export const WORKING_FILES_LIMIT = 2000;
export const FREE_SPACE_FLOOR_BYTES = 1024 * 1024 * 1024;
/** A file missing from an incomplete inventory counts as the run's when it changed later than this before the run started. */
const CHANGED_SINCE_SLACK_MS = 2000;
/** Directory names left out of the inventory (tool and environment caches, not program results). */
const INVENTORY_SKIPPED = new Set([".git", ".venv", "venv", "node_modules", "__pycache__", ".ipynb_checkpoints"]);
export const EXECUTION_EXTENSIONS_SECONDS = [1800, 3600] as const;

export type ExecutionStatus = "starting" | "running" | "completed" | "failed" | "timed_out" | "output_limit" | "cancelled" | "interrupted" | "not_started";
const FINAL_STATUSES: readonly ExecutionStatus[] = ["completed", "failed", "timed_out", "output_limit", "cancelled", "interrupted", "not_started"];
export const isFinalExecutionStatus = (status: string): boolean => (FINAL_STATUSES as readonly string[]).includes(status);

/** The disk protection bounds of a run (M11a review, chunk 6). */
export interface WorkingLimits { bytes: number; files: number; freeSpaceFloorBytes: number }

/** run/executions/<execId>/record.json: what the engine observed of one program run (never written by a model). */
export interface ExecutionRecord {
  schemaVersion: 1;
  execId: string;
  tool: "python";
  requestedBy: "model" | "user";
  operation: { opId: string; callId?: string; stageId?: string };
  entrypoint: string;
  args: string[];
  interpreter: { path: string; source: "configured" | "detected" } | null;
  workingDirectory: string;
  command: { flags: string[]; wrapper: "runpy"; wrapperSha256: string; shell: false };
  environment: { inherited: string[]; set: string[]; blanked: string[]; localDirectories: string };
  /**
   * workingBytes, workingFiles and freeSpaceFloorBytes (M11a review, chunk 6; absent in earlier records): the disk protection
   * bounds that applied (WorkingLimits).
   */
  limits: { timeoutMs: number; requestedTimeoutMs: number | null; configuredTimeoutMs: number; outputBytes: number; workingBytes?: number; workingFiles?: number; freeSpaceFloorBytes?: number };
  status: ExecutionStatus;
  registeredAt: string;
  launchedAt: string | null;
  deadlineAt: string | null;
  extensions: { at: string; additionalSeconds: number }[];
  pid: number | null;
  endedAt: string | null;
  exitCode: number | null;
  exitSignal: string | null;
  /** exit.json as the wrapper wrote it (the program ended by itself), or null. */
  exitMarker: { exitCode: number; how: string; job?: number } | null;
  /**
   * bytes: the size of the file (what was kept: at most the output limit for both files together). receivedBytes (M11a
   * review, chunk 5; absent in earlier records and after a restart): what the program wrote to the stream as this process
   * received it; more than bytes when the output limit (or a write that failed) cut what was kept.
   */
  stdout: { path: string; bytes: number | null; receivedBytes?: number };
  stderr: { path: string; bytes: number | null; receivedBytes?: number };
  inventoryPath: string;
  produced: ProducedFile[];
  /**
   * M11a review, chunk 6 (absent in earlier records): what the run added to its working directory and its local directories
   * as measured when it ended (bytes of new files and growth of changed files, files created; complete false when a part was
   * not looked at), and the files of the working directory it removed (in the inventory before, gone after; at most
   * REGISTER_FILE_LIMIT named, removedCount counts all).
   */
  workingArea?: { bytesAdded: number; filesCreated: number; complete: boolean };
  removed?: string[];
  removedCount?: number;
  summary: string;
  notes: string[];
  /** Set when a restart reconciled the run with its record (reconcile). */
  reconciledAt?: string;
  /**
   * sha256 of the entrypoint's bytes when the run was about to start (M11a review fix, batch 2): a later request that shows the
   * script says whether it still has these bytes. Absent in earlier records, and (before M12a) when the file could not be read then.
   */
  entrypointSha256?: string;
  /**
   * M12a part A (absent in earlier records): the copy of the script's bytes kept when the run was about to start
   * (run/executions/<execId>/source/<its task path>; its sha256 is entrypointSha256).
   */
  entrypointCopy?: { path: string; sha256: string };
  /**
   * M12a part A (absent in earlier records and in a record of a run that was not started): the receipt the executor writes from
   * this record once it is final (run/executions/<execId>/receipt.md; executionReceipt).
   */
  receipt?: string;
}


export interface ProgramProcess {
  readonly pid?: number;
  /** The program's standard output and standard error (pipes; the executor writes them to the run's files). */
  readonly stdout?: Readable | null;
  readonly stderr?: Readable | null;
  once(event: "spawn", listener: () => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: "close", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  kill(signal?: NodeJS.Signals | number): boolean;
  unref(): void;
}

export interface PythonToolsOptions {
  /** Store options of task writes (tests inject failures and crashes). */
  store?: StoreOptions;
  /** The interpreter the settings detected (cached runtime information), used when the task's configuration names none. */
  detectPython?: () => Promise<string | null>;
  clock?: () => Date;
  /** Test seams: the process start and the process-tree termination (defaults: child_process.spawn and taskkill /T /F). */
  spawnProcess?: (command: string, args: readonly string[], options: SpawnOptions) => ProgramProcess;
  terminateTree?: (pid: number) => Promise<void>;
  /** Test seam: whether a process id is alive and whose command line names this path (reconcile of a run a stopped engine left). */
  processNaming?: (pid: number, needle: string) => Promise<"named" | "other" | "gone" | "unknown">;
  /**
   * How long a terminated process may take to end before the result says its end was not confirmed (default, and at most,
   * PROGRAM_TERMINATION_WAIT_MS: the engine's wait for an aborted run, programStopGraceMs, is built on it).
   */
  terminationWaitMs?: number;
  pollMs?: number;
  /** Test seam: how long the output may stay open after the program exited (default, and at most, OUTPUT_DRAIN_MS). */
  outputDrainMs?: number;
  /** Test seam: the free bytes of the disk that holds a directory (default: fs.statfs; null when it cannot be read). */
  freeSpace?: (directory: string) => Promise<number | null>;
  /** Test seam: lower disk protection bounds (bytes and files at most WORKING_BYTES_LIMIT and WORKING_FILES_LIMIT). */
  workingLimits?: { bytes?: number; files?: number };
  /**
   * Test seam (F1, flow 1.5.0): the listing of an interpreter's installed packages when the execution configuration is saved
   * (recordEnvironment; default probeInterpreterEnvironment, which starts the interpreter once, never through spawnProcess, so that a
   * fake program start counts only program runs). capabilityNotes never calls it.
   */
  probeEnvironment?: (interpreter: string, cwd: string) => Promise<EnvironmentProbeOutput>;
}

/** A run's standard output and standard error as this process received them through the pipes and kept them in their files. */
interface OutputAccount {
  stdout: { received: number; kept: number; failure: string | null };
  stderr: { received: number; kept: number; failure: string | null };
  /** A process the program started still held the output open OUTPUT_DRAIN_MS after the program exited. */
  heldOpen: boolean;
}

/**
 * A run of this process. Its record is written by one queue (the start, an extension, the end), so an extension saved while the
 * run ends never lands after the final record; ended is set before the final record is queued, and an extension is then refused.
 */
interface LiveRun { root: string; execId: string; record: ExecutionRecord; deadline: number; store: FileRunStore; ended: boolean; writes: Promise<unknown>; write: (record: ExecutionRecord) => Promise<void> }
/** The runs of this process, by task and execution id (the extension control and the timer of the view read them). */
const LIVE = new Map<string, LiveRun>();
const liveKey = (root: string, execId: string) => `${process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root)}\u0000${execId}`;
/** Final records this process could not write, by task and execution id: written before the task's next run, and reported by reconcile. */
const HELD_RECORDS = new Map<string, ExecutionRecord>();

/**
 * Runs whose program output is on disk without its registration (a registration line could not be written), by task: registered
 * before the task's next request (settleRecords). SCANNED: the tasks whose records this process has looked through for such runs
 * once (after a restart the held lines of the stopped process are gone; the records say which files are not registered).
 */
const PENDING_REGISTRATIONS = new Map<string, Set<string>>();
const SCANNED = new Set<string>();
/**
 * The runs this process started, by task and execution id (M11a review, chunk 4): reconcileLeftRuns takes only records a
 * stopped process left, never a run of this process (a record says starting before the process exists and LIVE holds it).
 */
const OWN_RUNS = new Set<string>();
/**
 * The run of each task that is between its start registration and its end in this process (M11a review, chunk 6): the runs
 * of one task do not overlap, because the files a run produced are found by comparing the working directory before and after
 * it, and a run overlapping another would register the other's files as its own (and the other's as not its own).
 */
const ACTIVE_BY_TASK = new Map<string, { execId: string; requestedBy: "model" | "user" }>();
/**
 * M12a part A: runs whose receipt could not be written (or is out of date with their final record), by task: written before the
 * task's next request (settleRecords). After a restart the records are compared with their receipts once per task (SCANNED).
 */
const PENDING_RECEIPTS = new Map<string, Set<string>>();

/**
 * Tests simulating a process restart: forgets the runs and held records of this process (a new process starts with none).
 * Never used by the service.
 */
export function forgetProgramRuntime(): void {
  LIVE.clear(); HELD_RECORDS.clear(); PENDING_REGISTRATIONS.clear(); SCANNED.clear(); OWN_RUNS.clear(); ACTIVE_BY_TASK.clear(); PENDING_RECEIPTS.clear();
}

/** A run reconcileLeftRuns reconciled (now, or at an earlier start for a user run whose user tool record is missing). */
export interface LeftRun { execId: string; requestedBy: "model" | "user"; record: ExecutionRecord; result: ToolResult; reconciledNow: boolean }
/** A model run's execution id: the engine's operation id `${callId}-op-NN` (engine.ts). */
const MODEL_EXEC_ID = /^(call-[0-9a-f-]{36})-op-(\d{2,})$/;

const unregistered = (record: ExecutionRecord) => record.produced.some(file => file.sha256 && !file.registered && !file.note && !file.sameAs);

/**
 * Registers the produced files of a run whose registration could not be written (their bytes still as the record gives them),
 * and writes the record again with the files marked registered. Returns the paths registered now and those still missing.
 */
async function registerMissingOutput(store: FileRunStore, record: ExecutionRecord, now: string): Promise<{ registered: string[]; missing: string[] }> {
  const recordPath = executionPaths(record.execId).record;
  const registry = await readFileRegistry(store);
  const registrations: Registration[] = [];
  const missing: string[] = [];
  // M11a review (chunk 4): a registration line written meanwhile (a held line, written before the task's next request) is
  // found in the registry; the record then says so too (before, it kept "not registered" although the line was written).
  let found = false;
  for (const file of record.produced) {
    // A file that kept its earlier registration (sameAs; M11a review, chunk 6) is not this run's output to register.
    if (!file.sha256 || file.note || file.sameAs) continue;
    if (registry.some(line => line.path === file.path && line.sha256 === file.sha256 && line.execution?.recordPath === recordPath)) { if (!file.registered) found = true; file.registered = true; continue; }
    const bytes = await store.readBytes(file.path).catch(() => null);
    if (!bytes || sha256(bytes) !== file.sha256) { file.registered = false; file.note = "its bytes changed or it was removed before its registration could be written"; continue; }
    registrations.push({ path: file.path, origin: "program_output", requestedBy: record.requestedBy, bytes, execution: { recordPath },
      operation: { opId: record.operation.opId, tool: "python", ...(record.operation.callId ? { callId: record.operation.callId, stageId: record.operation.stageId } : {}) } });
  }
  if (registrations.length) {
    try { await registerFiles(store, registrations, now); for (const file of record.produced) if (registrations.some(item => item.path === file.path)) file.registered = true; }
    catch (error) {
      if (!(error instanceof RecordNotWritten) && !(error instanceof StorageIoError)) throw error;
      missing.push(...registrations.map(item => item.path));
    }
  }
  if (found || registrations.length || record.produced.some(file => file.note === "its bytes changed or it was removed before its registration could be written")) {
    await store.writeJson(recordPath, record);
    // M12a part A: the receipt follows the record it is written from.
    await writeReceipt(store, record);
  }
  return { registered: registrations.map(item => item.path).filter(item => !missing.includes(item)), missing };
}

// ---------------------------------------------------------------- receipts (M12a part A; decision D4)

// The masking of absolute paths (withoutAbsolutePaths) is in executionRecords.ts since the part A review (the request materials use it too).
const cellText = (text: string) => text.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();
/**
 * A task path in the receipt, exactly (M12a review, finding 14: the blanks of a file name were folded into one ASCII space, so the
 * receipt named a file and a copy that do not exist: two blanks, a no-break or an ideographic space are legal in a file name). A
 * path one line cannot show exactly (a control character or a line break in it, or a blank at its start or end) is given as a JSON
 * string, its escapes visible. In a table cell "|" is escaped (pathCell).
 */
const exactPath = (relative: string) => (/[\p{Cc}\p{Zl}\p{Zp}]|^\s|\s$/u.test(relative)
  ? JSON.stringify(relative).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`) : relative);
const pathCell = (relative: string) => exactPath(relative).replaceAll("|", "\\|");

/**
 * The receipt of a run (M12a part A; decision D4): written by the executor from the run's final record, facts only, every text
 * passed through `mask` (withoutAbsolutePaths) except the task paths of the files it lists (M12a review, finding 14: given exactly,
 * never masked, since a task path is no path of the machine and a file name may look like one). It gives what the run was, how it
 * ended, the result it returned (its summary and notes), its script and output files, every file it created or changed in its
 * working directory exactly once (path, bytes, sha256, registration, the copy kept of the bytes it left, or why not) and the files
 * of the working directory it removed. It names the record it was written from by the sha256 of the record's bytes (M12a review,
 * finding 22: recordSentence; a receipt naming its record as it is now is not written again).
 */
export function executionReceipt(record: ExecutionRecord, mask: (text: string) => string, maskArgument: (argument: string) => string = mask): string {
  const paths = executionPaths(record.execId);
  const ran = `${mask(record.entrypoint)}${record.args.length ? ` with the arguments ${JSON.stringify(record.args.map(maskArgument))}` : ""}`;
  const programLine = `- Program: ${ran}`, reproduction = programReproductionLines(record, mask, maskArgument);
  const stage = record.operation.stageId && isStageId(record.operation.stageId)
    ? `, stage ${String(stageIndex(record.operation.stageId) + 1).padStart(2, "0")} ${stageLabel(record.operation.stageId)} (${record.operation.stageId})` : "";
  const requester = record.requestedBy === "user" ? "the user (a tool request of the user)" : `the model (call ${record.operation.callId ?? "(not recorded)"}${stage})`;
  const interpreter = !record.interpreter ? "none" : record.interpreter.source === "configured" ? "the interpreter configured for this task" : "the interpreter detected in the settings";
  const exit = record.exitCode !== null ? `exit code ${record.exitCode}` : record.exitSignal ? `ended by signal ${record.exitSignal}` : "no exit code";
  const time = record.launchedAt && record.endedAt ? `${((Date.parse(record.endedAt) - Date.parse(record.launchedAt)) / 1000).toFixed(2)} s` : "no running time";
  // A record without a copy (the receipt of a run recorded before M12a that this build reconciled; every later run that started kept
  // one) says so in the words of decision D7, never that the bytes are not kept (part A review, finding 4).
  const script = record.entrypointCopy ? `${record.entrypoint}, sha256 ${record.entrypointCopy.sha256}; a copy of the bytes the run started from is kept at ${record.entrypointCopy.path}`
    : `${record.entrypoint}${record.entrypointSha256 ? `, sha256 ${record.entrypointSha256}` : "; the bytes the run started from are not recorded"}; ${BEFORE_COPIES}`;
  const stream = (part: ExecutionRecord["stdout"]) => `${part.path}, ${part.bytes === null ? "size not recorded" : `${count(part.bytes)} bytes kept`}`
    + `${part.receivedBytes !== undefined && part.receivedBytes !== part.bytes ? `; the program wrote ${count(part.receivedBytes)} bytes to it` : ""}`;
  const limits = record.limits;
  const lines = [
    `# Receipt of program run ${record.execId}`,
    "",
    `Written by the application from the execution record ${paths.record} once the run had ended; no model wrote it. It states what the application observed of this run `
    + `and does not say that a result is correct. Absolute paths of the machine are not given. ${recordSentence(record)}`,
    "",
    programLine,
    `- Requested by: ${requester}`,
    `- Interpreter: ${interpreter}; working directory ${record.workingDirectory}/`,
    `- Status: ${record.status}, ${exit}; started ${record.launchedAt ?? "never"}, ended ${record.endedAt ?? "(not recorded)"}, ${time}${record.reconciledAt ? `; reconciled with its record after a restart at ${record.reconciledAt}` : ""}`,
    `- Script: ${script}`,
    `- Standard output: ${stream(record.stdout)}`,
    `- Standard error: ${stream(record.stderr)}`,
    `- Limits: time ${count(limits.timeoutMs)} ms, output ${count(limits.outputBytes)} bytes${limits.workingBytes !== undefined ? `, files added ${count(limits.workingBytes)} bytes and ${count(limits.workingFiles ?? 0)} new files, free space kept ${count(limits.freeSpaceFloorBytes ?? 0)} bytes` : ""}`,
    ...reproduction,
    ...(record.workingArea ? [`- Added in ${record.workingDirectory}/ and its local directories: ${count(record.workingArea.bytesAdded)} bytes, ${count(record.workingArea.filesCreated)} new files${record.workingArea.complete ? "" : " (part of the working directory was not looked at)"}`] : []),
    "",
    "## Result",
    "",
    [record.summary, ...record.notes].filter(Boolean).join(" ") || "(no result recorded)",
    "",
    `## Files the run created or changed in ${record.workingDirectory}/`,
    "",
  ];
  // The lines that give task paths exactly (finding 14): their other texts are masked here, cell by cell, and the line is not masked again.
  // These argument lines were masked before serialization; do not interpret
  // their JSON escaping as another absolute path during the final prose pass.
  const exact = new Set<number>([lines.indexOf(programLine), lines.indexOf(reproduction[0])]);
  if (!record.produced.length) lines.push("None.");
  else {
    lines.push("| File | Change | Bytes | sha256 | Registration | Copy of the bytes the run left |", "| --- | --- | --- | --- | --- | --- |");
    for (const file of record.produced) {
      const registration = file.registered ? "registered as program output of this run"
        : file.sameAs ? `not registered again: its bytes are those it is registered with as ${file.sameAs.origin}${file.sameAs.recordPath ? ` by ${file.sameAs.recordPath}` : ""}`
          : file.note ? `not registered: ${file.note}` : "registration not written yet (it is written before the task's next request)";
      const copy = file.keptAt ? `kept at ${pathCell(file.keptAt)}` : mask(cellText(file.notKept ? `not kept: ${file.notKept}`
        : file.sameAs ? "not kept (its bytes are those of that registration)" : file.registered ? "not kept (not recorded why)" : "not kept (not registered)"));
      exact.add(lines.length);
      lines.push(`| ${pathCell(file.path)} | ${file.change} | ${count(file.bytes)} | ${file.sha256 ?? "not read"} | ${mask(cellText(registration))} | ${copy} |`);
    }
  }
  if (record.removedCount !== undefined) {
    const removed = record.removed ?? [];
    lines.push("", `## Files of ${record.workingDirectory}/ that were there before the run and are gone after it`, "");
    for (const file of removed) { exact.add(lines.length); lines.push(`- ${exactPath(file)}`); }
    if (!removed.length) lines.push("None.");
    if (record.removedCount > removed.length) lines.push(`- and ${count(record.removedCount - removed.length)} more`);
  }
  return `${lines.map((line, index) => (exact.has(index) ? line : mask(line))).join("\n").replace(/\n+$/, "")}\n`;
}

/** The receipt of a run as it is written for this task (its absolute paths left out). */
async function receiptText(store: FileRunStore, record: ExecutionRecord): Promise<string> {
  const real = await realpathNative(store.root).catch(() => store.root);
  const roots = [store.root, real], interpreter = record.interpreter?.path ?? null;
  return executionReceipt(record, text => withoutAbsolutePaths(text, roots, interpreter), argument => withoutAbsoluteArgumentPaths(argument, roots, interpreter));
}

/**
 * M12a review (finding 22): the sentence of a receipt that names the record it was written from, by the sha256 of the record's bytes
 * as the application writes them (jsonFileText; a record read back gives the same text). A receipt on disk is up to date when it names
 * its record as the record is now (receiptNamesRecord), and only then is it left as it is: its text depends on the task's directory too
 * (the absolute paths it leaves out are those of the task's directory when it was written), so comparing it with a receipt made again
 * rewrote, after the task was copied or moved to another directory, the receipts of runs whose records had not changed, the old
 * directory's paths in their error texts turned into "<a path outside the task>". A receipt edited outside the application that still
 * names its record is not noticed (only the receipts the application writes are relied on; part A handoff, known limits).
 */
const recordSentence = (record: ExecutionRecord) => `The record's bytes had sha256 ${sha256(Buffer.from(jsonFileText(record), "utf8"))} when this receipt was written from them.`;
const receiptNamesRecord = (receipt: string | null, record: ExecutionRecord) => receipt !== null && receipt.includes(recordSentence(record));

/**
 * Writes the receipt of a run whose final record names one (M12a part A), unless the receipt on disk names that record as it is
 * (M12a review, finding 22: receiptNamesRecord, not a comparison with the text made again). One that cannot be written is held for
 * the task (PENDING_RECEIPTS) and written before its next request; returns why, or null.
 */
async function writeReceipt(store: FileRunStore, record: ExecutionRecord): Promise<string | null> {
  if (!record.receipt || !isFinalExecutionStatus(record.status)) return null;
  const key = liveKey(store.root, "");
  const receiptPath = executionPaths(record.execId).receipt;
  try {
    if (!receiptNamesRecord(await store.readText(receiptPath).catch(() => null), record)) await store.writeText(receiptPath, await receiptText(store, record));
    PENDING_RECEIPTS.get(key)?.delete(record.execId);
    return null;
  } catch (error) {
    if (!(error instanceof StorageIoError)) throw error;
    PENDING_RECEIPTS.set(key, (PENDING_RECEIPTS.get(key) ?? new Set<string>()).add(record.execId));
    return errorText(error);
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\.+$/, "");
const count = (value: number) => value.toLocaleString("en-US");
/** Items for a result, at most 20 named (total: how many there are). */
const listed = (items: readonly string[], total: number) => `${items.slice(0, 20).join(", ")}${total > Math.min(items.length, 20) ? `, and ${count(total - Math.min(items.length, 20))} more` : ""}`;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const realpathNative = (target: string) => new Promise<string>((resolve, reject) => realpathCallback.native(target, (error, resolved) => (error ? reject(error) : resolve(resolved))));
const insideOf = (parent: string, child: string) => { const relative = path.relative(parent, child); return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative)); };
const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;

/**
 * Ends a process tree: taskkill /T /F on Windows (server/src/v4/execution.ts:257-258), waited for at most
 * PROGRAM_TREE_KILL_WAIT_MS (the engine's wait for an aborted run counts it, toolRounds.ts programStopGraceMs); the process
 * group elsewhere.
 */
export async function terminateProcessTree(pid: number): Promise<void> {
  if (process.platform === "win32") {
    const taskkill = path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "System32", "taskkill.exe");
    await new Promise<void>(resolve => {
      const killer = spawn(taskkill, ["/PID", String(pid), "/T", "/F"], { windowsHide: true, shell: false, stdio: "ignore" });
      const timer = setTimeout(() => { try { killer.kill(); } catch { /* the child's own end is awaited by the caller */ } resolve(); }, PROGRAM_TREE_KILL_WAIT_MS);
      killer.once("error", () => { clearTimeout(timer); try { process.kill(pid); } catch { /* not running */ } resolve(); });
      killer.once("close", () => { clearTimeout(timer); resolve(); });
    });
    return;
  }
  try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* not running */ } }
}

/**
 * Whether a process id is alive and its command line names `needle` (the run's exit.json path, unique per run), read
 * through the operating system (Windows: Win32_Process through PowerShell; elsewhere /proc). "other": alive with another
 * command line (a reused process id); "unknown": it could not be checked.
 */
export async function processNaming(pid: number, needle: string): Promise<"named" | "other" | "gone" | "unknown"> {
  try { process.kill(pid, 0); }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ESRCH" ? "gone" : "unknown"; }
  if (process.platform === "win32") {
    const shell = path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { [Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$p.CommandLine))) }`;
    const output = await new Promise<string | null>(resolve => {
      const child = spawn(shell, ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"] });
      let text = "";
      const timer = setTimeout(() => { try { child.kill(); } catch { /* ended */ } resolve(null); }, 20_000);
      child.stdout?.on("data", (chunk: Buffer) => { text += chunk.toString("utf8"); });
      child.once("error", () => { clearTimeout(timer); resolve(null); });
      child.once("close", code => { clearTimeout(timer); resolve(code === 0 ? text.trim() : null); });
    });
    if (output === null) return "unknown";
    if (!output) return "gone";
    const commandLine = Buffer.from(output, "base64").toString("utf8");
    const normalize = (text: string) => text.replaceAll("/", "\\").toLowerCase();
    return normalize(commandLine).includes(normalize(needle)) ? "named" : "other";
  }
  try {
    const commandLine = (await fs.readFile(`/proc/${pid}/cmdline`)).toString("utf8").replaceAll("\0", " ");
    return commandLine.includes(needle) ? "named" : "other";
  } catch { return "unknown"; }
}

/** links: the file's hard link count as the walk found it (not kept in inventory-before.json). */
type Inventory = Map<string, { size: number; mtimeMs: number; ctimeMs: number; links?: number }>;
interface InventoryFile { schemaVersion: 1; complete: boolean; entries: [string, number, number, number][]; note?: string }

/** The free bytes of the disk that holds a directory, or null when they cannot be read (M11a review, chunk 6). */
async function freeBytes(directory: string): Promise<number | null> {
  try { const info = await fs.statfs(directory); return Number(info.bavail) * Number(info.bsize); } catch { return null; }
}

/** What a run added so far to its working directory and its local directories (M11a review, chunk 6; disk protection). */
interface WorkingGrowth {
  bytes: number; files: number;
  /** A directory held more entries than the walk looks at: after a complete inventory, the run created more entries than the file limit. */
  entriesOver: boolean;
  /** false: part of the working directory was not looked at (its inventory before the run was incomplete and the walk reached its bound). */
  complete: boolean;
}

/**
 * Measures what a run has added to its working directory and its local directories (made empty for the run): new files whole,
 * changed files by what they grew, and new files counted. A file of the working directory missing from an incomplete inventory
 * taken before the run counts only when it changed after the run started (since). Links are not followed, and the tool caches
 * the inventory leaves out (INVENTORY_SKIPPED) are left out of the working directory here too. The walk ends as soon as a bound
 * is exceeded (stopAt) and after a bounded number of entries (entriesBound more than the INVENTORY_LIMIT entries an inventory
 * looks at): past it, a working directory whose inventory before was complete, or the local directories, hold more new files
 * and directories than entriesBound (entriesOver); after an incomplete inventory the rest is not looked at (complete false).
 * Never throws.
 */
async function workingGrowth(cwd: string, before: { files: Inventory; complete: boolean }, localDirectory: string, since: number, limits: { bytes: number; files: number }, stopAt: boolean): Promise<WorkingGrowth> {
  const growth: WorkingGrowth = { bytes: 0, files: 0, entriesOver: false, complete: true };
  const over = () => stopAt && (growth.bytes > limits.bytes || growth.files > limits.files);
  const walk = async (root: string, relative: string, depth: number, budget: { left: number }, known: { files: Inventory; complete: boolean } | null): Promise<"done" | "over" | "budget"> => {
    if (depth > INVENTORY_DEPTH) return "done";
    let names: string[];
    try { names = await fs.readdir(path.join(root, relative)); } catch { return "done"; }
    for (const name of names) {
      if (known && INVENTORY_SKIPPED.has(name)) continue;
      if (--budget.left < 0) return "budget";
      const child = relative ? `${relative}/${name}` : name;
      let info;
      try { info = await fs.lstat(path.join(root, child)); } catch { continue; }
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) { const walked = await walk(root, child, depth + 1, budget, known); if (walked !== "done") return walked; continue; }
      if (!info.isFile()) continue;
      const previous = known?.files.get(child);
      if (previous) {
        if (previous.size === info.size && previous.mtimeMs === info.mtimeMs && previous.ctimeMs === info.ctimeMs) continue;
        growth.bytes += Math.max(0, info.size - previous.size);
      } else {
        if (known && !known.complete && Math.max(info.mtimeMs, info.ctimeMs, info.birthtimeMs) < since - CHANGED_SINCE_SLACK_MS) continue;
        growth.files++;
        growth.bytes += info.size;
      }
      if (over()) return "over";
    }
    return "done";
  };
  const working = await walk(cwd, "", 0, { left: INVENTORY_LIMIT + entriesBound(limits) }, before);
  if (working === "budget") { if (before.complete) growth.entriesOver = true; else growth.complete = false; }
  if (working === "over" || (stopAt && growth.entriesOver)) return growth;
  if (await walk(localDirectory, "", 0, { left: entriesBound(limits) }, null) === "budget") growth.entriesOver = true;
  return growth;
}
/** The new entries (files and directories) a run may create before the walk stops looking: twice the file limit. */
const entriesBound = (limits: { files: number }) => 2 * limits.files;

/** Files of a directory (relative, forward slashes), bounded; links and junctions are not followed. */
async function inventory(directory: string): Promise<{ files: Inventory; complete: boolean; note?: string }> {
  const files: Inventory = new Map();
  let entries = 0;
  let note: string | undefined;
  const walk = async (relative: string, depth: number): Promise<boolean> => {
    if (depth > INVENTORY_DEPTH) { note = `directories deeper than ${INVENTORY_DEPTH} levels were not looked at (${relative})`; return true; }
    let names: string[];
    try { names = await fs.readdir(path.join(directory, relative)); } catch { return true; }
    for (const name of names.sort()) {
      if (INVENTORY_SKIPPED.has(name)) continue;
      if (++entries > INVENTORY_LIMIT) { note = `the working directory holds more than ${count(INVENTORY_LIMIT)} entries; only the first were looked at`; return false; }
      const child = relative ? `${relative}/${name}` : name;
      let info;
      try { info = await fs.lstat(path.join(directory, child)); } catch { continue; }
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) { if (!await walk(child, depth + 1)) return false; }
      else if (info.isFile()) files.set(child, { size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, links: info.nlink });
    }
    return true;
  };
  const complete = await walk("", 0);
  return { files, complete: complete && note === undefined, ...(note ? { note } : {}) };
}

/** Reads at most `limit` bytes from the start of a file (null when it cannot be read). */
async function readPrefix(absolute: string, limit: number): Promise<{ bytes: Buffer; size: number } | null> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(absolute, "r");
    const size = (await handle.stat()).size;
    const length = Math.max(0, Math.min(size, limit));
    const bytes = Buffer.alloc(length);
    const { bytesRead } = length ? await handle.read(bytes, 0, length, 0) : { bytesRead: 0 };
    return { bytes: bytes.subarray(0, bytesRead), size };
  } catch { return null; }
  finally { await handle?.close().catch(() => undefined); }
}

/**
 * Reads a whole file, unless the open file is larger than `limit` bytes: then only its size is returned and nothing is read (M12a
 * review, finding 17: memory protection, as for a registered file). Throws what the file system throws.
 */
async function readBounded(absolute: string, limit: number): Promise<{ bytes: Buffer } | { size: number }> {
  const handle = await fs.open(absolute, "r");
  try {
    const size = (await handle.stat()).size;
    if (size > limit) return { size };
    const bytes = await handle.readFile();
    return bytes.length > limit ? { size: bytes.length } : { bytes };
  } finally { await handle.close().catch(() => undefined); }
}

/**
 * One part of a run's output as returned to the model: what its file holds (read up to the output limit), with the bytes the
 * program wrote to it when known (written). overLimit: the output limit cut what was kept (otherwise a write that failed did).
 */
function showOutput(label: string, part: { bytes: Buffer; size: number } | null, written: number | undefined, overLimit: boolean): string {
  if (!part) return `--- ${label}: could not be read ---\n`;
  const text = part.bytes.toString("utf8");
  const size = Math.max(part.size, written ?? 0);
  const tail = size <= part.bytes.length ? ""
    : overLimit || written === undefined ? `\n--- cut at the output limit: ${count(part.bytes.length)} of ${count(size)} bytes shown ---\n`
      : `\n--- ${count(part.bytes.length)} of ${count(size)} bytes shown: the rest could not be saved ---\n`;
  return `--- ${label} (${count(size)} bytes) ---\n${text}${text && !text.endsWith("\n") ? "\n" : ""}${tail}`;
}

/**
 * The program's own environment: SYSTEMROOT and WINDIR from the backend, fixed values, per-run local directories, and on
 * Windows the variables libuv would otherwise copy from the backend, given empty.
 */
export function programEnvironment(localDirectory: string, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = probeEnvironmentVariables(source);
  for (const name of LOCAL_DIRECTORY_VARIABLES) env[name] = localDirectory;
  return env;
}

/**
 * The program environment without its per-run local directories (F1, flow 1.5.0: the listing of the installed packages, which has no run
 * of its own): SYSTEMROOT and WINDIR from the backend, the fixed values, and on Windows the variables libuv would otherwise copy, given empty.
 */
export function probeEnvironmentVariables(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  if (process.platform === "win32") for (const name of BLANKED_ON_WINDOWS) env[name] = "";
  for (const name of INHERITED_ENVIRONMENT) if (source[name] !== undefined) env[name] = source[name];
  return Object.assign(env, FIXED_ENVIRONMENT);
}

// ---------------------------------------------------------------- the packages installed in the interpreter (F1, flow 1.5.0)

/**
 * F1 (flow 1.5.0, M287 part B; owner-approved scope of 2026-10-29): the per-task note of the python tool names the distributions installed
 * in the interpreter the task's programs run with, so that an author does not spend a tool round finding out what a program can import.
 *   - They are listed once, when the execution configuration is saved: LightweightService.saveExecutionConfig calls recordEnvironment after
 *     a successful save, outside the task's exclusive section, and answers once it ended. The record, service/python-environment.json, is
 *     not a task file (the file tools keep service/ from the model; a linked run does not inherit service/, and says "not recorded").
 *   - capabilityNotes only reads that file and never starts an interpreter: the blind qualification (tools/lightweight/blind/
 *     codexStageBinding.mjs) recomputes the note with seams that throw on any start and requires the same text, the fake programs of the
 *     tests count every start, and the note is the same from one request of a task to the next (a stable request prefix) until the
 *     configuration is saved again. A record is used only for the interpreter the configuration (or, naming none, the detection) names now,
 *     compared as a path (without case on Windows), and only when made by this probe text (probeSha256); otherwise "not recorded".
 *   - The listing is "<interpreter> -I -B -X utf8 -c ENVIRONMENT_PROBE" (a program run's flags but -u; not -S, which would leave
 *     site-packages off sys.path) in the program environment without its local directories (probeEnvironmentVariables), in the task's
 *     service/ directory, bounded by ENVIRONMENT_PROBE_LIMITS (its time and its output end its process tree, as a program run's do).
 *   - The note: sorted by canonical name (PEP 503) in code-unit order (not the locale's), names and versions checked (the others counted as
 *     left out), at most noteEntries entries and noteCharacters characters with "and N more"; pip, setuptools and wheel are not listed and the
 *     note says once that there is no automatic installation and a program must not install packages (environment-contract.json:
 *     "no automatic installation"); no timestamp and no absolute path (M12a part A second review, finding 2: the note goes with every request).
 * Known limit: a package installed later into the same interpreter is not seen until the configuration is saved again.
 */
export const PYTHON_ENVIRONMENT_PATH = "service/python-environment.json";
/** The interpreter options of the listing: those of a program run (PYTHON_FLAGS) without -u (its output is read once it ended). */
export const ENVIRONMENT_PROBE_FLAGS = Object.freeze(["-I", "-B", "-X", "utf8"]);
/**
 * The listing (the probe of tools/bootstrap_python_environment.py, reduced): every distribution importlib.metadata finds on sys.path, the
 * first of each canonical name (the one an import finds), and how many had no readable name; one JSON line, ASCII only.
 */
export const ENVIRONMENT_PROBE = [
  "import importlib.metadata as m,json,re,sys",
  "seen={};skipped=0",
  "for d in m.distributions():",
  " try:",
  "  n=(d.metadata['Name'] or '').strip();v=(d.version or '').strip()",
  " except Exception:",
  "  skipped+=1;continue",
  " if not n:",
  "  skipped+=1;continue",
  " seen.setdefault(re.sub(r'[-_.]+','-',n).lower(),(n,v))",
  "print(json.dumps({'python':sys.version.split()[0],'packages':[seen[k] for k in sorted(seen)],'skipped':skipped},ensure_ascii=True))",
].join("\n");
/** The sha256 of the probe text, recorded with each listing (computed when used: modules run no code on import, FP-E05). */
export const environmentProbeSha256 = () => createHash("sha256").update(ENVIRONMENT_PROBE, "utf8").digest("hex");
/**
 * Bounds of the listing and of its note (fixed, like the registration bounds; runtime-defaults.md section 6): its time and its output (over
 * either, its process tree is ended), the last part of its standard error kept for the reason of a failure, the entries and characters of the list
 * in the note, and the characters of a failure's reason.
 */
export const ENVIRONMENT_PROBE_LIMITS = Object.freeze({ timeoutMs: 20_000, stdoutBytes: 256 * 1024, stderrBytes: 4096, noteEntries: 150, noteCharacters: 4000, failureCharacters: 300 });
/** Package installers, never listed in the note (their absence from it says nothing of whether they are installed). */
export const PACKAGE_INSTALLERS = Object.freeze(["pip", "setuptools", "wheel"]);
/** A distribution name (PEP 508) and a version as the note gives them; anything else is left out and counted. */
const PACKAGE_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
const PACKAGE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+!-]{0,63}$/;
const PYTHON_VERSION = /^\d{1,3}\.\d{1,3}[0-9A-Za-z.+-]{0,24}$/;
/** PEP 503 normalization: runs of -, _ and . become one -, lower case. */
export const canonicalPackageName = (name: string) => name.replace(/[-_.]+/g, "-").toLowerCase();
const NO_INSTALLATION = "there is no automatic installation, and a program must not install packages";

export interface InstalledPackage { name: string; version: string }
/** service/python-environment.json (F1, flow 1.5.0): one listing of the packages installed in an interpreter. */
export interface PythonEnvironmentRecord {
  schemaVersion: 1;
  /** The interpreter listed (absolute) and whether the configuration named it or the settings detected it. */
  interpreter: string;
  source: "configured" | "detected";
  probedAt: string;
  /** sha256 of ENVIRONMENT_PROBE: a record made with another probe text is not used. */
  probeSha256: string;
  python: string | null;
  /** By canonical name in code-unit order, one per canonical name, installers included (the note leaves them out). */
  packages: InstalledPackage[];
  /** The entries the probe skipped (no readable name) and those whose name or version is not one. */
  leftOut: number;
  /** Why there is no listing (without absolute paths), or null. */
  failure: string | null;
}
/** What the listing's process gave: its exit code, its output (at most ENVIRONMENT_PROBE_LIMITS), and why it did not end by itself, or null. */
export interface EnvironmentProbeOutput { exitCode: number | null; stdout: string; stderr: string; failure: string | null }
export interface EnvironmentProbeSeams {
  spawnProcess?: (command: string, args: readonly string[], options: SpawnOptions) => ProgramProcess;
  terminateTree?: (pid: number) => Promise<void>;
  /** Tests: a shorter time limit (at most ENVIRONMENT_PROBE_LIMITS.timeoutMs), and a shorter wait for the end once the tree was ended. */
  timeoutMs?: number;
  endWaitMs?: number;
}

/**
 * Starts the listing once and returns what it gave (never throws): a start that fails, output over stdoutBytes and a run over timeoutMs are
 * failures; over either bound its process tree is ended (terminateProcessTree) and its end awaited at most PROGRAM_TERMINATION_WAIT_MS.
 */
export async function probeInterpreterEnvironment(interpreter: string, cwd: string, seams: EnvironmentProbeSeams = {}): Promise<EnvironmentProbeOutput> {
  const limits = ENVIRONMENT_PROBE_LIMITS;
  const timeoutMs = Math.min(seams.timeoutMs ?? limits.timeoutMs, limits.timeoutMs);
  const endWaitMs = Math.min(seams.endWaitMs ?? PROGRAM_TERMINATION_WAIT_MS, PROGRAM_TERMINATION_WAIT_MS);
  let child: ProgramProcess;
  try {
    const start = seams.spawnProcess ?? ((command: string, args: readonly string[], options: SpawnOptions) => spawn(command, [...args], options) as ChildProcess);
    child = start(interpreter, [...ENVIRONMENT_PROBE_FLAGS, "-c", ENVIRONMENT_PROBE],
      { cwd, env: probeEnvironmentVariables(), shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) { return { exitCode: null, stdout: "", stderr: "", failure: `the interpreter could not be started (${errorText(error)})` }; }
  return new Promise<EnvironmentProbeOutput>(resolve => {
    const stdout: Buffer[] = [], timers: NodeJS.Timeout[] = [];
    // Standard error: only its last stderrBytes are kept (a traceback ends with its reason).
    let stdoutBytes = 0, stderr = Buffer.alloc(0), failure: string | null = null, settled = false, ended = false;
    const settle = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      for (const timer of timers) clearTimeout(timer);
      resolve({ exitCode, stdout: Buffer.concat(stdout).toString("utf8"), stderr: stderr.toString("utf8"), failure });
    };
    const end = (why: string) => {
      if (ended || settled) return;
      ended = true;
      failure ??= why;
      if (child.pid) void (seams.terminateTree ?? terminateProcessTree)(child.pid).catch(() => undefined);
      else { try { child.kill(); } catch { /* not running */ } }
      timers.push(setTimeout(() => settle(null), endWaitMs));
    };
    timers.push(setTimeout(() => end(`it did not end within ${timeoutMs / 1000} s, and its process tree was ended`), timeoutMs));
    child.stdout?.on("data", (chunk: Buffer) => {
      if (ended) return;
      if (stdoutBytes + chunk.length > limits.stdoutBytes) { end(`its output exceeded ${count(limits.stdoutBytes)} bytes, and its process tree was ended`); return; }
      stdoutBytes += chunk.length;
      stdout.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => { const joined = Buffer.concat([stderr, chunk]); stderr = joined.subarray(Math.max(0, joined.length - limits.stderrBytes)); });
    child.stdout?.on("error", () => undefined);
    child.stderr?.on("error", () => undefined);
    child.once("error", error => { failure ??= `the interpreter could not be started (${errorText(error)})`; settle(null); });
    // A process the listing started could hold its output open: its end is not awaited longer than a program run's (OUTPUT_DRAIN_MS).
    child.once("exit", code => { if (!settled) timers.push(setTimeout(() => settle(code), OUTPUT_DRAIN_MS)); });
    child.once("close", code => settle(code));
  });
}

/** The probe's JSON line, checked: one entry per canonical name (the first), sorted in code-unit order; null when it is not one. */
function parseEnvironmentListing(stdout: string): { python: string | null; packages: InstalledPackage[]; leftOut: number } | null {
  const line = stdout.split(/\r?\n/).map(item => item.trim()).filter(Boolean).at(-1);
  let parsed: unknown;
  try { parsed = line === undefined ? null : JSON.parse(line); } catch { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray((parsed as { packages?: unknown }).packages)) return null;
  const listing = parsed as { python?: unknown; packages: unknown[]; skipped?: unknown };
  let leftOut = Number.isSafeInteger(listing.skipped) && (listing.skipped as number) >= 0 ? listing.skipped as number : 0;
  const byName = new Map<string, InstalledPackage>();
  for (const entry of listing.packages) {
    const [name, version] = Array.isArray(entry) && entry.length === 2 ? entry as unknown[] : [null, null];
    if (typeof name !== "string" || typeof version !== "string" || !PACKAGE_NAME.test(name) || !PACKAGE_VERSION.test(version)) { leftOut++; continue; }
    const key = canonicalPackageName(name);
    if (!byName.has(key)) byName.set(key, { name, version });
  }
  const packages = [...byName.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, item]) => item);
  return { python: typeof listing.python === "string" && PYTHON_VERSION.test(listing.python) ? listing.python : null, packages, leftOut };
}

/** The record of one listing (pure); `withoutPaths` takes the absolute paths out of a failure's reason. */
export function environmentRecordOf(target: { interpreter: string; source: "configured" | "detected" }, probedAt: string, output: EnvironmentProbeOutput,
  withoutPaths: (text: string) => string): PythonEnvironmentRecord {
  const base = { schemaVersion: 1 as const, interpreter: target.interpreter, source: target.source, probedAt, probeSha256: environmentProbeSha256() };
  const failed = (reason: string): PythonEnvironmentRecord => {
    const text = withoutPaths(reason).replace(/\s+/g, " ").trim();
    const bound = ENVIRONMENT_PROBE_LIMITS.failureCharacters;
    return { ...base, python: null, packages: [], leftOut: 0, failure: text.length > bound ? `${text.slice(0, bound - 3)}...` : text };
  };
  if (output.failure !== null) return failed(output.failure);
  if (output.exitCode !== 0) {
    const last = output.stderr.split(/\r?\n/).map(item => item.trim()).filter(Boolean).at(-1);
    return failed(`${output.exitCode === null ? "it ended without an exit code" : `it ended with exit code ${output.exitCode}`}${last ? `: ${last}` : ""}`);
  }
  const listing = parseEnvironmentListing(output.stdout);
  return listing ? { ...base, ...listing, failure: null } : failed("its output was not the list of installed packages");
}

/** A record as the application writes it, made with this probe text (anything else is not used). */
function usableEnvironmentRecord(value: unknown): value is PythonEnvironmentRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const entry = (item: unknown) => Boolean(item) && typeof item === "object" && typeof (item as InstalledPackage).name === "string" && PACKAGE_NAME.test((item as InstalledPackage).name)
    && typeof (item as InstalledPackage).version === "string" && PACKAGE_VERSION.test((item as InstalledPackage).version);
  return record.schemaVersion === 1 && typeof record.interpreter === "string" && path.isAbsolute(record.interpreter) && (record.source === "configured" || record.source === "detected")
    && typeof record.probedAt === "string" && record.probeSha256 === environmentProbeSha256()
    && (record.python === null || (typeof record.python === "string" && PYTHON_VERSION.test(record.python)))
    && Array.isArray(record.packages) && record.packages.every(entry) && Number.isSafeInteger(record.leftOut) && (record.leftOut as number) >= 0
    && (record.failure === null || (typeof record.failure === "string" && record.failure.length <= ENVIRONMENT_PROBE_LIMITS.failureCharacters && !/[\r\n]/.test(record.failure)));
}

/** The record of the interpreter a run would use now, or null (none, another interpreter's, an older probe's, unreadable). Reads only. */
async function readEnvironmentRecord(store: FileRunStore, interpreter: string): Promise<PythonEnvironmentRecord | null> {
  const stored = await store.readOptionalJson<unknown>(PYTHON_ENVIRONMENT_PATH).catch(() => null);
  return usableEnvironmentRecord(stored) && path.isAbsolute(interpreter) && sameEnvironmentPath(stored.interpreter, interpreter) ? stored : null;
}

/** The sentences of the note about the installed packages (F1): the listing, its failure, or that none is recorded. */
export function environmentNote(record: PythonEnvironmentRecord | null): string {
  const lists = `a program can list them with importlib.metadata. ${NO_INSTALLATION[0].toUpperCase()}${NO_INSTALLATION.slice(1)}.`;
  if (!record) return `The packages installed in the interpreter are not recorded for this task; ${lists}`;
  if (record.failure !== null) return `The packages installed in the interpreter could not be listed when the execution configuration was saved (${record.failure}); ${lists}`;
  const shown = record.packages.filter(item => !PACKAGE_INSTALLERS.includes(canonicalPackageName(item.name)));
  const items: string[] = [];
  let characters = 0;
  for (const item of shown) {
    const next = characters + (items.length ? 2 : 0) + item.name.length + 1 + item.version.length;
    if (items.length >= ENVIRONMENT_PROBE_LIMITS.noteEntries || next > ENVIRONMENT_PROBE_LIMITS.noteCharacters) break;
    items.push(`${item.name} ${item.version}`);
    characters = next;
  }
  const more = shown.length - items.length;
  const list = shown.length
    ? `${count(shown.length)} ${shown.length === 1 ? "package" : "packages"} (name version): ${items.join(", ")}${more ? `, and ${count(more)} more` : ""}; and the standard library.`
    : "no packages besides the standard library.";
  const leftOut = record.leftOut ? ` ${count(record.leftOut)} installed ${record.leftOut === 1 ? "entry" : "entries"} without a readable name and version ${record.leftOut === 1 ? "is" : "are"} not listed.` : "";
  return `Installed in the interpreter${record.python ? ` (Python ${record.python})` : ""} when the execution configuration was saved: ${list}${leftOut} `
    + `Package installers (${PACKAGE_INSTALLERS.join(", ")}) are not listed: ${NO_INSTALLATION}.`;
}

/** The writes of each task's python-environment.json, one at a time (FileRunStore: two writes of one path must not overlap). */
const ENVIRONMENT_WRITES = new Map<string, Promise<unknown>>();
async function oneEnvironmentWrite<T>(taskRoot: string, write: () => Promise<T>): Promise<T> {
  const key = liveKey(taskRoot, "");
  const next = (ENVIRONMENT_WRITES.get(key) ?? Promise.resolve()).catch(() => undefined).then(write);
  ENVIRONMENT_WRITES.set(key, next);
  try { return await next; } finally { if (ENVIRONMENT_WRITES.get(key) === next) ENVIRONMENT_WRITES.delete(key); }
}

/** Program execution (tool python). One instance serves every task of the service. */
export class PythonTools implements ToolExecutor {
  readonly tools = PYTHON_TOOL_NAMES;
  private readonly terminationWaitMs: number;
  private readonly pollMs: number;
  private readonly outputDrainMs: number;
  private readonly workingLimits: WorkingLimits;

  constructor(private readonly options: PythonToolsOptions = {}) {
    this.terminationWaitMs = Math.min(options.terminationWaitMs ?? PROGRAM_TERMINATION_WAIT_MS, PROGRAM_TERMINATION_WAIT_MS);
    this.pollMs = options.pollMs ?? POLL_MS;
    this.outputDrainMs = Math.min(options.outputDrainMs ?? OUTPUT_DRAIN_MS, OUTPUT_DRAIN_MS);
    this.workingLimits = Object.freeze({ bytes: Math.min(options.workingLimits?.bytes ?? WORKING_BYTES_LIMIT, WORKING_BYTES_LIMIT),
      files: Math.min(options.workingLimits?.files ?? WORKING_FILES_LIMIT, WORKING_FILES_LIMIT), freeSpaceFloorBytes: FREE_SPACE_FLOOR_BYTES });
  }

  private now(): string { return (this.options.clock?.() ?? new Date()).toISOString(); }
  private store(root: string): FileRunStore { return new FileRunStore(root, this.options.store); }

  /** The runs of a task running in this process now (the timer of the view). */
  running(taskRoot: string): ExecutionRecord[] {
    return [...LIVE.values()].filter(live => liveKey(live.root, live.execId) === liveKey(taskRoot, live.execId)).map(live => structuredClone(live.record));
  }

  /**
   * Extends the deadline of a run of this process by 30 minutes or an hour (the existing +30m and +1h controls; charter
   * 9.3). The extension is recorded first and applies only once the record is saved. Returns the record, or the problem.
   */
  async extend(taskRoot: string, execId: unknown, additionalSeconds: unknown): Promise<ExecutionRecord | { location: string; value: string; acceptable: string }> {
    if (!(EXECUTION_EXTENSIONS_SECONDS as readonly unknown[]).includes(additionalSeconds))
      return { location: "extend execution: additionalSeconds", value: JSON.stringify(additionalSeconds) ?? "(missing)", acceptable: "1800 or 3600" };
    const live = typeof execId === "string" ? LIVE.get(liveKey(taskRoot, execId)) : undefined;
    if (!live || live.ended || live.record.status !== "running") return { location: "extend execution: execId", value: JSON.stringify(execId) ?? "(missing)", acceptable: "the id of a program run that is running now" };
    const at = this.now();
    const deadline = Math.max(live.deadline, Date.now()) + (additionalSeconds as number) * 1000;
    const next = { ...live.record, deadlineAt: new Date(deadline).toISOString(), extensions: [...live.record.extensions, { at, additionalSeconds: additionalSeconds as number }] };
    await live.write(next);
    if (live.ended || LIVE.get(liveKey(taskRoot, live.execId)) !== live)
      return { location: "extend execution: execId", value: JSON.stringify(execId) ?? "(missing)", acceptable: "the id of a program run that is running now (this run ended while the extension was being saved)" };
    live.record.deadlineAt = next.deadlineAt;
    live.record.extensions = next.extensions;
    live.deadline = deadline;
    return structuredClone(live.record);
  }

  /**
   * Per-task notes of the capability statement: the interpreter, the working directory and the limits that will apply, and (F1, flow 1.5.0)
   * the packages installed in the interpreter as recorded when the execution configuration was saved (environmentNote). Reads only: no
   * interpreter is ever started here (the blind qualification recomputes this note with seams that throw on any start).
   */
  async capabilityNotes(taskRoot: string): Promise<Partial<Record<ToolName, string>>> {
    try {
      const store = this.store(taskRoot);
      const config = await readExecutionConfigStrict(store);
      const detected = config.pythonExecutable ? null : await this.options.detectPython?.().catch(() => null) ?? null;
      const interpreter = config.pythonExecutable ? "the configured interpreter" : detected ? "the interpreter detected in the settings (none is configured for this task)" : "no interpreter (none is configured or detected; a run is not started)";
      const used = config.pythonExecutable ?? detected;
      const packages = used ? ` ${environmentNote(await readEnvironmentRecord(store, used))}` : "";
      return { python: `${interpreter}; working directory ${config.workingDirectory}/; program time limit ${count(config.timeoutMs)} ms; output limit ${count(config.outputBytes!)} bytes (standard output and standard error together).${packages}` };
    } catch (error) {
      // Without the absolute paths of the error text (M12a part A second review, finding 2: this note goes with every request).
      const real = await realpathNative(taskRoot).catch(() => taskRoot);
      return { python: `the execution configuration could not be read now (${withoutAbsolutePaths(errorText(error), [taskRoot, real], null)}); the result of a run states what applied.` };
    }
  }

  /**
   * F1 (flow 1.5.0): lists the packages installed in the interpreter the task's configuration names (or, naming none, the one the settings
   * detected) and writes service/python-environment.json. The service calls it after each successful save of the execution configuration,
   * outside the task's exclusive section (the listing may take up to ENVIRONMENT_PROBE_LIMITS.timeoutMs). The record is written only while
   * the configuration still names that interpreter (a save meanwhile lists its own), one write of a task at a time. Returns the record
   * written, or null (no interpreter, or another one named meanwhile). A listing that failed is a record too (its failure). Throws only when
   * the record cannot be written (StorageIoError; the service reports it, and the note then says what the file on disk allows).
   */
  async recordEnvironment(taskRoot: string): Promise<PythonEnvironmentRecord | null> {
    const store = this.store(taskRoot);
    const target = await this.environmentTarget(store);
    if (!target) return null;
    const cwd = path.join(taskRoot, "service");
    const info = await fs.stat(target.interpreter).catch(() => null);
    let output: EnvironmentProbeOutput;
    if (!info?.isFile()) output = { exitCode: null, stdout: "", stderr: "", failure: `the ${target.source} interpreter is not an existing file` };
    else {
      await fs.mkdir(cwd, { recursive: true }).catch(() => undefined);
      const probe = this.options.probeEnvironment ?? ((interpreter: string, directory: string) => probeInterpreterEnvironment(interpreter, directory, { terminateTree: this.options.terminateTree }));
      output = await probe(target.interpreter, cwd).catch((error: unknown) => ({ exitCode: null, stdout: "", stderr: "", failure: `the listing failed (${errorText(error)})` }));
    }
    const real = await realpathNative(taskRoot).catch(() => taskRoot);
    const record = environmentRecordOf(target, this.now(), output, text => withoutAbsolutePaths(text, [taskRoot, real], target.interpreter));
    return oneEnvironmentWrite(taskRoot, async () => {
      const current = await this.environmentTarget(store);
      if (!current || !sameEnvironmentPath(current.interpreter, target.interpreter)) return null;
      await store.writeJson(PYTHON_ENVIRONMENT_PATH, record);
      return record;
    });
  }

  /** The interpreter a run of the task would use now (as ProgramRun resolves it), absolute, or null. */
  private async environmentTarget(store: FileRunStore): Promise<{ interpreter: string; source: "configured" | "detected" } | null> {
    const config = await readExecutionConfigStrict(store).catch(() => null);
    if (!config) return null;
    const interpreter = config.pythonExecutable ?? await this.options.detectPython?.().catch(() => null) ?? null;
    return interpreter && path.isAbsolute(interpreter) ? { interpreter: path.resolve(interpreter), source: config.pythonExecutable ? "configured" : "detected" } : null;
  }

  async execute(operation: ToolOperation): Promise<ToolResult> {
    const store = this.store(operation.taskRoot);
    await writeHeldRecords(store);
    await this.writeHeldExecutionRecords(store);
    return new ProgramRun(this, operation, store).run();
  }

  /** A run found running after a restart (the engine's operation record says running and no result is saved). */
  async reconcile(operation: ToolOperation): Promise<ToolResult | null> {
    if (operation.tool !== "python") return null;
    const store = this.store(operation.taskRoot);
    return new ProgramRun(this, operation, store).reconcile();
  }

  /**
   * Records this process could not write are written again before each request of the task (the engine calls it; charter 8:
   * every file keeps its origin class): the held registration lines, the held final records of ended runs, the program
   * output of runs whose registration could not be written (found in the records once per task after a restart), and (M12a
   * part A) the receipts that could not be written or are out of date with their final record (likewise found once per task
   * after a restart; only records that name a receipt, so a record written before M12a gets none). Never throws.
   */
  async settleRecords(taskRoot: string): Promise<void> {
    const store = this.store(taskRoot);
    await writeHeldRecords(store).catch(() => undefined);
    await this.writeHeldExecutionRecords(store).catch(() => undefined);
    const key = liveKey(taskRoot, "");
    const pending = PENDING_REGISTRATIONS.get(key) ?? new Set<string>();
    const receipts = PENDING_RECEIPTS.get(key) ?? new Set<string>();
    if (!SCANNED.has(key)) {
      try {
        for (const name of (await store.list(EXECUTIONS_DIRECTORY)).filter(item => EXEC_ID_PATTERN.test(item))) {
          const record = await store.readOptionalJson<ExecutionRecord>(executionPaths(name).record).catch(() => null);
          if (record && isFinalExecutionStatus(record.status) && unregistered(record)) pending.add(name);
          // Out of date: the receipt does not name its record as it is now (M12a review, finding 22).
          if (record && isFinalExecutionStatus(record.status) && record.receipt
            && !receiptNamesRecord(await store.readText(executionPaths(name).receipt).catch(() => null), record)) receipts.add(name);
        }
        SCANNED.add(key);
      } catch { /* scanned again before the next request */ }
    }
    for (const execId of [...pending]) {
      if (LIVE.has(liveKey(taskRoot, execId))) continue;
      try {
        const record = await store.readOptionalJson<ExecutionRecord>(executionPaths(execId).record);
        if (!record || !isFinalExecutionStatus(record.status)) { pending.delete(execId); continue; }
        const { missing } = await registerMissingOutput(store, record, this.now());
        if (!missing.length) pending.delete(execId);
      } catch { /* tried again before the next request */ }
    }
    if (pending.size) PENDING_REGISTRATIONS.set(key, pending); else PENDING_REGISTRATIONS.delete(key);
    if (receipts.size) PENDING_RECEIPTS.set(key, receipts);
    for (const execId of [...(PENDING_RECEIPTS.get(key) ?? [])]) {
      if (LIVE.has(liveKey(taskRoot, execId))) continue;
      try {
        const record = await store.readOptionalJson<ExecutionRecord>(executionPaths(execId).record);
        if (!record || !isFinalExecutionStatus(record.status) || !record.receipt) { PENDING_RECEIPTS.get(key)?.delete(execId); continue; }
        await writeReceipt(store, record);
      } catch { /* tried again before the next request */ }
    }
    if (!PENDING_RECEIPTS.get(key)?.size) PENDING_RECEIPTS.delete(key);
  }

  /**
   * M11a review (chunk 4; charter 9.3, plan M11a item 1: after a restart an execution whose state is unknown is checked
   * against its process and its output first). The service's startup scan calls it for every task. The engine reconciles a
   * model's run whose tool operation it finds running (continueToolRound), but two kinds of run are met by no operation:
   *   - a user's run (a user tool request, service.ts userTool, keeps no operation record of the engine);
   *   - a model's run whose operation result the engine had already saved (it waited programStopGraceMs in vain) before the
   *     process stopped, while the executor had not yet written the run's end.
   * Each such run whose record has no end, and that this process did not start, is reconciled exactly as the engine's own
   * (ProgramRun.reconcile): a program still alive under its recorded process id (named by its own command line) has its
   * process tree ended, a program that wrote exit.json ended by itself while the backend was stopped and is registered so,
   * any other run is interrupted with the output it wrote so far, and the files it produced are registered as its program
   * output. Nothing is started again. A model's run whose operation is not yet saved (or cannot be read) is left to the engine.
   * Also returned: a user's run that has ended and that `unrecorded` names (its user tool record is missing), with its result
   * from its record: one reconciled at an earlier start whose user tool record could not be written then, and (M11a review,
   * chunk 7) one that ended in the stopped process before its user tool record was written (that process died while writing
   * it, or could not write it). A record that cannot be read, or a run that cannot be reconciled now, is named in `problems`
   * and tried again at the next start.
   */
  async reconcileLeftRuns(taskRoot: string, unrecorded: (execId: string) => boolean = () => false): Promise<{ runs: LeftRun[]; problems: string[] }> {
    const store = this.store(taskRoot);
    const runs: LeftRun[] = [];
    const problems: string[] = [];
    for (const execId of (await store.list(EXECUTIONS_DIRECTORY)).filter(item => EXEC_ID_PATTERN.test(item))) {
      const key = liveKey(taskRoot, execId);
      if (OWN_RUNS.has(key) || LIVE.has(key)) continue;
      const recordPath = executionPaths(execId).record;
      try {
        const record = await store.readOptionalJson<ExecutionRecord>(recordPath);
        if (!record) continue;
        if (record.schemaVersion !== 1 || record.execId !== execId || (record.requestedBy !== "model" && record.requestedBy !== "user"))
          throw new Error("it is not an execution record of this run (schemaVersion 1, its execution id, requested by model or user)");
        const operation: ToolOperation = {
          opId: execId, callId: record.operation?.callId ?? execId, stageId: (record.operation?.stageId ?? "final_report") as ToolOperation["stageId"], position: 1,
          tool: "python", params: { entrypoint: record.entrypoint, args: record.args }, taskRoot, signal: new AbortController().signal, requestedBy: record.requestedBy,
        };
        if (isFinalExecutionStatus(record.status)) {
          if (record.requestedBy === "user" && unrecorded(execId))
            runs.push({ execId, requestedBy: "user", record, result: await new ProgramRun(this, operation, store).resultOfFinalRecord(record, record.reconciledAt
              ? `This run was reconciled with its record at a restart (${record.reconciledAt}); its result is given from that record.`
              : "This run had ended, but its user tool record had not been written (the backend could not write it, or stopped before it did); its result is given from its execution record."), reconciledNow: false });
          continue;
        }
        if (record.requestedBy === "model") {
          // The engine reconciles a run whose operation it finds running; only a run whose operation result is saved is left here.
          const model = MODEL_EXEC_ID.exec(execId);
          const op = model ? await store.readOptionalJson<{ status?: unknown }>(toolRoundPaths(model[1]).op(Number(model[2]))).catch(() => null) : null;
          if (op?.status !== "result_saved") continue;
          operation.position = Number(model![2]);
        }
        const result = await new ProgramRun(this, operation, store).reconcile();
        if (!result) continue;
        const ended = await store.readOptionalJson<ExecutionRecord>(recordPath).catch(() => null) ?? HELD_RECORDS.get(key) ?? record;
        runs.push({ execId, requestedBy: record.requestedBy, record: ended, result, reconciledNow: true });
      } catch (error) {
        problems.push(`${recordPath}: ${errorText(error)}`);
      }
    }
    return { runs, problems };
  }

  /**
   * M12a review (finding 15): the final records of the task's ended runs that this process holds because they could not be written
   * yet (HELD_RECORDS: tried again before the task's next run and request). The request materials give such a run from its final
   * record (the record on disk has no end, no files produced and no receipt). Copies; never throws.
   */
  async heldExecutionRecords(taskRoot: string): Promise<ExecutionRecord[]> {
    const task = liveKey(taskRoot, "");
    return [...HELD_RECORDS].filter(([key]) => key.startsWith(task)).map(([, record]) => structuredClone(record));
  }

  /** Final records held because they could not be written are written first (their runs have ended), each followed by its receipt (M12a part A). */
  async writeHeldExecutionRecords(store: FileRunStore): Promise<void> {
    for (const [key, record] of [...HELD_RECORDS]) {
      if (!key.startsWith(`${liveKey(store.root, "")}`)) continue;
      try { await store.writeJson(executionPaths(record.execId).record, record); HELD_RECORDS.delete(key); }
      catch (error) { if (!(error instanceof StorageIoError)) throw error; continue; }
      await writeReceipt(store, record);
    }
  }

  /** @internal */ get internals() { return { options: this.options, terminationWaitMs: this.terminationWaitMs, pollMs: this.pollMs, outputDrainMs: this.outputDrainMs, workingLimits: this.workingLimits, now: () => this.now() }; }
}

/** Why a run was ended by the executor (disk: by the disk protection, M11a review, chunk 6). */
interface StopReason { status: ExecutionStatus; text: string; disk?: boolean }

/** One run of a program: from its checks to its result. */
class ProgramRun {
  private readonly execId: string;
  private readonly paths: ReturnType<typeof executionPaths>;
  private readonly requestedBy: "model" | "user";
  private readonly notes: string[] = [];
  private readonly limits: AppliedLimit[] = [];
  /** The run of this process while its program runs (its record writes go through its queue). */
  private live: LiveRun | null = null;
  /** When this process took the inventory before the program (real time; null for a run reconciled after a restart). */
  private startedAt: number | null = null;
  /** The interpreter's path as the run's record names it, once known (masked in the result: given). */
  private interpreter: string | null = null;

  constructor(private readonly tools: PythonTools, private readonly operation: ToolOperation, private readonly store: FileRunStore) {
    this.execId = operation.opId;
    this.paths = executionPaths(this.execId);
    this.requestedBy = operation.requestedBy ?? "model";
  }

  private get options() { return this.tools.internals.options; }
  private now(): string { return this.tools.internals.now(); }
  private absolute(relative: string): string { return path.join(this.store.root, ...relative.split("/")); }

  /** The disk protection bounds of a run: those its record names, else (an earlier record) the executor's. */
  private workingLimits(record: ExecutionRecord): WorkingLimits {
    const own = this.tools.internals.workingLimits;
    return { bytes: record.limits.workingBytes ?? own.bytes, files: record.limits.workingFiles ?? own.files, freeSpaceFloorBytes: record.limits.freeSpaceFloorBytes ?? own.freeSpaceFloorBytes };
  }

  /** Why what a run added to its working directory and local directories is over the disk protection bounds, or null. */
  private diskOver(record: ExecutionRecord, growth: WorkingGrowth, disk: WorkingLimits): string | null {
    const where = `${record.workingDirectory}/ and its local directories (${this.paths.env}/)`;
    if (growth.entriesOver) return `The program created more than ${count(entriesBound(disk))} files and directories in ${where}, beyond the ${count(disk.files)} new files a run may create there (disk protection)`;
    if (growth.files > disk.files) return `The program created more than ${count(disk.files)} files in ${where}, the number of new files a run may create there (disk protection)`;
    if (growth.bytes > disk.bytes) return `The files the program wrote in ${where} added more than ${count(disk.bytes)} bytes, what a run may add there (disk protection)`;
    return null;
  }

  private baseRecord(): ExecutionRecord {
    const op = this.operation;
    return {
      schemaVersion: 1, execId: this.execId, tool: "python", requestedBy: this.requestedBy,
      operation: { opId: op.opId, ...(this.requestedBy === "model" ? { callId: op.callId, stageId: op.stageId } : {}) },
      entrypoint: typeof op.params.entrypoint === "string" ? op.params.entrypoint : "", args: Array.isArray(op.params.args) ? (op.params.args as unknown[]).map(String) : [],
      interpreter: null, workingDirectory: WORKING_DIRECTORY,
      command: { flags: [...PYTHON_FLAGS], wrapper: "runpy", wrapperSha256: wrapperSha256(), shell: false },
      environment: { inherited: [...INHERITED_ENVIRONMENT], set: [...Object.keys(FIXED_ENVIRONMENT), ...LOCAL_DIRECTORY_VARIABLES],
        blanked: process.platform === "win32" ? [...BLANKED_ON_WINDOWS] : [], localDirectories: this.paths.env },
      limits: { timeoutMs: 0, requestedTimeoutMs: null, configuredTimeoutMs: 0, outputBytes: 0 },
      status: "starting", registeredAt: this.now(), launchedAt: null, deadlineAt: null, extensions: [], pid: null, endedAt: null, exitCode: null, exitSignal: null,
      exitMarker: null, stdout: { path: this.paths.stdout, bytes: null }, stderr: { path: this.paths.stderr, bytes: null }, inventoryPath: this.paths.inventory,
      produced: [], summary: "", notes: [],
    };
  }

  /** A run that was not started: its result (and, best effort, its record, so the attempt is on record). */
  private async notStarted(record: ExecutionRecord | null, reason: string, writeRecord = true): Promise<ToolResult> {
    const summary = `Not started: ${reason}. Nothing ran.`;
    if (record && writeRecord) {
      const final = { ...record, status: "not_started" as const, endedAt: this.now(), summary, notes: [...record.notes, ...this.notes] };
      try { await this.store.writeJson(this.paths.record, final); }
      catch (error) { this.notes.push(`The record of this attempt could not be written (${errorText(error)}).`); }
    }
    return { outcome: "failed", summary: [summary, ...this.notes].join(" "), ...(record && writeRecord ? { files: [this.paths.record] } : {}) };
  }

  private cancelledBeforeStart(record: ExecutionRecord | null): Promise<ToolResult> {
    const control = userControlOf(this.operation.signal.reason);
    return this.notStarted(record, `the user ${control === "pause" ? "paused" : control === "stop" ? "stopped" : "cancelled"} the run before the program started (user cancelled)`, record !== null)
      .then(result => ({ ...result, outcome: "cancelled" as const }));
  }

  /**
   * The result as it is given back (M12a part A second review, finding 2: no absolute path of this machine reaches a request, and
   * the error texts of the operating system name them, as do the paths of an interpreter): its text without them, as the receipt
   * gives it (withoutAbsolutePaths). The record keeps the text as it was; the program's own output is given as it wrote it.
   */
  private async given(result: ToolResult): Promise<ToolResult> {
    const real = await realpathNative(this.store.root).catch(() => this.store.root);
    return { ...result, summary: withoutAbsolutePaths(result.summary, [this.store.root, real], this.interpreter) };
  }

  /** A run requested now: from its checks to its result, given without absolute paths. */
  async run(): Promise<ToolResult> { return this.given(await this.attempt()); }

  private async attempt(): Promise<ToolResult> {
    const op = this.operation;
    if (!EXEC_ID_PATTERN.test(this.execId)) return this.notStarted(null, `the operation id ${JSON.stringify(this.execId)} cannot name an execution record`);
    if (op.signal.aborted) return this.cancelledBeforeStart(null);
    if (await this.store.exists(this.paths.record).catch(() => false))
      return this.notStarted(null, `an execution record ${this.paths.record} exists for this operation already; a run is never started twice for one operation`);
    this.paths.env = compactExecutionEnvironmentPath(this.execId);
    const record = this.baseRecord();

    // Checks before a start (a configuration that does not allow a start is the result, never a pause).
    const problems: string[] = [];
    const entry = checkToolPath(op.params.entrypoint, "python");
    if (!entry.ok) problems.push(`the entrypoint ${JSON.stringify(op.params.entrypoint)} is not a .py file path of this task (${entry.acceptable})`);
    else record.entrypoint = entry.path;
    const args = op.params.args === undefined ? [] : op.params.args;
    if (!Array.isArray(args) || args.some(arg => typeof arg !== "string" || arg.includes("\0"))) problems.push("args must be a list of text arguments");
    else record.args = [...args as string[]];
    const requested = op.params.timeoutMs;
    if (requested !== undefined && (!Number.isSafeInteger(requested) || (requested as number) < 1)) problems.push("timeoutMs must be a positive integer number of milliseconds");
    let config: Awaited<ReturnType<typeof readExecutionConfigStrict>> | null = null;
    let storageFailure = false;
    try { config = await readExecutionConfigStrict(this.store); }
    catch (error) {
      problems.push(`the execution configuration could not be used (${errorText(error)})`);
      // An operating-system error (not content that names no valid configuration): local storage, not the program (M11a review, chunk 5).
      storageFailure = error instanceof StorageIoError && error.code !== undefined;
    }
    if (config) {
      record.workingDirectory = config.workingDirectory;
      const disk = this.tools.internals.workingLimits;
      record.limits = { timeoutMs: Math.min(typeof requested === "number" && requested >= 1 ? requested : config.timeoutMs, config.timeoutMs), requestedTimeoutMs: typeof requested === "number" ? requested : null,
        configuredTimeoutMs: config.timeoutMs, outputBytes: config.outputBytes!, workingBytes: disk.bytes, workingFiles: disk.files, freeSpaceFloorBytes: disk.freeSpaceFloorBytes };
      const detected = config.pythonExecutable ? null : await this.options.detectPython?.().catch(() => null) ?? null;
      const interpreter = config.pythonExecutable ?? detected;
      if (!interpreter) problems.push("no Python interpreter is configured for this task and none was detected in the settings (the user can choose one in the task's execution configuration)");
      else if (!path.isAbsolute(interpreter)) problems.push(`the interpreter ${JSON.stringify(interpreter)} is not an absolute path`);
      else {
        const info = await fs.stat(interpreter).catch(() => null);
        if (!info?.isFile()) problems.push(`the ${config.pythonExecutable ? "configured" : "detected"} interpreter ${interpreter} is not an existing file`);
        else {
          record.interpreter = { path: path.resolve(interpreter), source: config.pythonExecutable ? "configured" : "detected" };
          this.interpreter = record.interpreter.path;
        }
      }
    }
    const located = config && entry.ok ? await this.locate(config.workingDirectory, entry.path, problems) : null;
    if (problems.length) {
      if (storageFailure) this.notes.push(LOCAL_STORAGE_NOTE);
      return this.notStarted(record, problems.join("; "));
    }
    if (executionEnvironmentPathTooLong(this.absolute(this.paths.env)))
      return this.notStarted(record, `this task's compact local environment directory still exceeds ${WINDOWS_LOCAL_ENVIRONMENT_MAX_CHARACTERS} characters on Windows; explicitly use a shorter deployment/task directory, preserving this task and its records. No shared environment or automatic relocation is used`);
    if (op.signal.aborted) return this.cancelledBeforeStart(record);
    // Disk protection (M11a review, chunk 6): no start while the disk that holds the task has less than the floor free.
    const floor = record.limits.freeSpaceFloorBytes!;
    const free = await (this.options.freeSpace ?? freeBytes)(located!.cwd).catch(() => null);
    if (free !== null && free < floor) {
      this.notes.push(LOCAL_STORAGE_NOTE);
      return this.notStarted(record, `the disk that holds this task has ${count(free)} bytes free, less than the ${count(floor)} bytes kept free for the task's own records (disk protection); a run starts again once there is room`);
    }
    // One run of a task at a time (M11a review, chunk 6): taken and checked with no wait in between, released when the run ends.
    const task = liveKey(this.store.root, "");
    const other = ACTIVE_BY_TASK.get(task);
    if (other) return this.notStarted(record, `another program run of this task is running now (${other.execId}, requested by the ${other.requestedBy}); the runs of one task do not overlap, so that the files each run writes are registered as its own output. Request this run again once that run has ended`);
    ACTIVE_BY_TASK.set(task, { execId: this.execId, requestedBy: this.requestedBy });
    try { return await this.start(record, located!); }
    finally { if (ACTIVE_BY_TASK.get(task)?.execId === this.execId) ACTIVE_BY_TASK.delete(task); }
  }

  /** From the start registration to the result (the run holds its task's turn: ACTIVE_BY_TASK). */
  private async start(record: ExecutionRecord, located: { cwd: string; script: string }): Promise<ToolResult> {
    const op = this.operation;
    // The bytes the program starts from (the wrapper reads the file right after), so that a later request showing it can say whether it changed.
    // M12a review (finding 17): a script larger than a registered file may be (REGISTER_FILE_BYTES) is not read, and the run is not started:
    // its copy is bounded like the copies of the outputs (runtime-defaults.md, "程序运行保留的副本").
    let scriptBytes: Buffer;
    try {
      const read = await readBounded(located.script, REGISTER_FILE_BYTES);
      if ("size" in read) return this.notStarted(record, `its program script ${record.entrypoint} has ${count(read.size)} bytes, more than the ${count(REGISTER_FILE_BYTES)} bytes a copy kept of a run's script may have (the bound of a registered file)`);
      scriptBytes = read.bytes;
    } catch (error) { this.notes.push(LOCAL_STORAGE_NOTE); return this.notStarted(record, `its program script ${record.entrypoint} could not be read to keep a copy of it (${errorText(error)})`); }
    record.entrypointSha256 = sha256(scriptBytes);
    // M12a part A (plan M12a item 1, "保留旧程序"; decision D5): a copy of those bytes beside the record, before the start registration,
    // so that the script a run started from can be shown however the file changes later. A copy that cannot be kept is the tool's own
    // file that cannot be written (like the record below): the run is not started. M12a review (finding 17): so is a copy that would leave
    // less than the free-space floor on the task's disk, checked as for the copies of the outputs (keepOutputs); the check before the
    // start (attempt) did not count the copy.
    const floor = record.limits.freeSpaceFloorBytes!;
    const free = await (this.options.freeSpace ?? freeBytes)(this.store.root).catch(() => null);
    if (free !== null && free - scriptBytes.length < floor) {
      this.notes.push(LOCAL_STORAGE_NOTE);
      return this.notStarted(record, `the disk that holds this task has ${count(free)} bytes free, and a copy of its program script (${count(scriptBytes.length)} bytes) would leave less than the ${count(floor)} bytes kept free for the task's own records (disk protection); a run starts again once there is room`);
    }
    const copy = sourceCopyPath(this.execId, record.entrypoint);
    try { await this.store.writeText(copy, scriptBytes); }
    catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      this.notes.push(LOCAL_STORAGE_NOTE);
      return this.notStarted(record, `a copy of its program script could not be kept at ${copy} (${errorText(error)})`);
    }
    record.entrypointCopy = { path: copy, sha256: record.entrypointSha256 };

    // Start registration: the record exists before the process can start, so a restart finds every run. From here on the run
    // is this process's own (reconcileLeftRuns never takes it for a run a stopped process left).
    OWN_RUNS.add(liveKey(this.store.root, this.execId));
    try { await this.store.writeJson(this.paths.record, record); }
    catch (error) { this.notes.push(LOCAL_STORAGE_NOTE); return this.notStarted(null, `its execution record ${this.paths.record} could not be written (${errorText(error)})`); }
    let before: Awaited<ReturnType<typeof inventory>>;
    try {
      this.startedAt = Date.now();
      before = await inventory(located.cwd);
      const file: InventoryFile = { schemaVersion: 1, complete: before.complete, entries: [...before.files].map(([name, stamp]) => [name, stamp.size, stamp.mtimeMs, stamp.ctimeMs]), ...(before.note ? { note: before.note } : {}) };
      await this.store.writeJson(this.paths.inventory, file);
      // Output on disk: the files standard output and standard error are written to, and the program's local directories.
      await this.store.writeText(this.paths.stdout, "");
      await this.store.writeText(this.paths.stderr, "");
      await createExecutionEnvironment(this.store.root, this.paths.env);
    } catch (error) { this.notes.push(LOCAL_STORAGE_NOTE); return this.notStarted(record, `its output files could not be prepared (${errorText(error)})`); }
    if (op.signal.aborted) return this.cancelledBeforeStart(record);
    return this.launch(record, located, before);
  }

  /** The real working directory (inside the task's real working/) and the entrypoint (inside the task); problems are added. */
  private async locate(workingDirectory: string, entrypoint: string, problems: string[]): Promise<{ cwd: string; script: string } | null> {
    let root: string;
    try { root = await realpathNative(this.store.root); }
    catch (error) { problems.push(`the task directory could not be resolved (${errorText(error)})`); return null; }
    const working = path.join(root, WORKING_DIRECTORY);
    const configured = workingDirectory.replaceAll("\\", "/").split("/").filter(part => part && part !== ".");
    if (configured[0] !== WORKING_DIRECTORY || configured.includes("..")) { problems.push(`the configured working directory ${JSON.stringify(workingDirectory)} is not inside ${WORKING_DIRECTORY}/`); return null; }
    let cwd: string;
    try {
      await fs.mkdir(path.join(root, ...configured), { recursive: true });
      cwd = await realpathNative(path.join(root, ...configured));
    } catch (error) { problems.push(`the working directory ${workingDirectory} could not be created or resolved (${errorText(error)})`); return null; }
    // Checked on disk before every run (charter 9.3; codex hand-over note): a junction under working/ that leads elsewhere is refused.
    if (!insideOf(working, cwd) || !(await fs.stat(cwd).then(info => info.isDirectory(), () => false))) {
      problems.push(`the working directory ${workingDirectory} does not lie inside the task's ${WORKING_DIRECTORY}/ directory on disk (a link or junction leads elsewhere)`);
      return null;
    }
    const parts = entrypoint.split("/");
    if (isEngineInternalPath(parts)) { problems.push(`${entrypoint} is an engine file, not a program of this task`); return null; }
    let script: string;
    try { script = await realpathNative(path.join(root, ...parts)); }
    catch { problems.push(`the entrypoint ${entrypoint} does not exist in this task (write it with write_file first)`); return null; }
    if (!insideOf(root, script)) { problems.push(`the entrypoint ${entrypoint} does not lie inside this task on disk (a link or junction leads elsewhere)`); return null; }
    if (!(await fs.stat(script).then(info => info.isFile(), () => false))) { problems.push(`the entrypoint ${entrypoint} is not a file`); return null; }
    return { cwd, script };
  }

  private async launch(record: ExecutionRecord, located: { cwd: string; script: string }, before: Awaited<ReturnType<typeof inventory>>): Promise<ToolResult> {
    const { terminationWaitMs, pollMs, outputDrainMs } = this.tools.internals;
    const stdoutPath = this.absolute(this.paths.stdout), stderrPath = this.absolute(this.paths.stderr), markerPath = this.absolute(this.paths.marker);
    const env = programEnvironment(this.absolute(this.paths.env));
    const limit = record.limits.outputBytes;
    // M11a review, chunk 5: standard output and standard error come through pipes, and this process writes them to their files
    // chunk by chunk as they arrive (synchronously, so what arrived is on disk however the run ends), never more than the output
    // limit of both together; the limit ends the run as soon as it is exceeded. Before, the files were the program's own standard
    // output and error and the limit was checked every 100 ms by their size: a program writing fast left hundreds of MB on disk
    // (the output returned was bounded, the files were not). The v4 and v5 references keep a bounded prefix in the same way.
    const output: OutputAccount = { stdout: { received: 0, kept: 0, failure: null }, stderr: { received: 0, kept: 0, failure: null }, heldOpen: false };
    const files: Record<"stdout" | "stderr", number | null> = { stdout: null, stderr: null };
    let child: ProgramProcess | undefined;
    let spawned = false, exited = false, closed = false, launchError: string | null = null, exitCode: number | null = null, exitSignal: string | null = null;
    let finish!: () => void;
    const ended = new Promise<void>(resolve => { finish = resolve; });
    let sawExit!: () => void;
    const exitSeen = new Promise<void>(resolve => { sawExit = resolve; });
    let drainTimer: NodeJS.Timeout | null = null;
    const stopping: { reason: StopReason | null; terminated: Promise<void> | null } = { reason: null, terminated: null };
    const stop = (status: ExecutionStatus, text: string, disk = false) => {
      if (stopping.reason || exited || closed || !child?.pid) return;
      stopping.reason = { status, text, ...(disk ? { disk } : {}) };
      stopping.terminated = (this.options.terminateTree ?? terminateProcessTree)(child.pid).catch(() => undefined);
    };
    const closeFiles = () => {
      for (const name of ["stdout", "stderr"] as const) {
        const fd = files[name];
        files[name] = null;
        if (fd !== null) try { closeSync(fd); } catch { /* already closed */ }
      }
    };
    /** Stops reading the output (a process that left the tree may still hold it) and closes the files; nothing is written after it. */
    const release = () => {
      if (drainTimer) clearTimeout(drainTimer);
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      closeFiles();
    };
    const receive = (name: "stdout" | "stderr", chunk: Buffer) => {
      const stream = output[name];
      stream.received += chunk.length;
      const room = limit - output.stdout.kept - output.stderr.kept;
      const fd = files[name];
      if (room > 0 && fd !== null && stream.failure === null) {
        const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
        let written = 0;
        try { while (written < part.length) written += writeSync(fd, part, written, part.length - written); }
        catch (error) { stream.failure = errorText(error); }
        stream.kept += written;
      }
      if (output.stdout.received + output.stderr.received > limit) stop("output_limit", `Standard output and standard error together exceeded the output limit of ${count(limit)} bytes`);
    };
    try {
      files.stdout = openSync(stdoutPath, "a");
      files.stderr = openSync(stderrPath, "a");
      const spawnProcess = this.options.spawnProcess ?? ((command, args, options) => spawn(command, [...args], options) as ChildProcess);
      child = spawnProcess(record.interpreter!.path, [...PYTHON_FLAGS, "-c", RUNPY_WRAPPER, markerPath, located.script, ...record.args],
        { cwd: located.cwd, env, shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      closeFiles();
      return this.finish(record, { launchError: errorText(error), before, located });
    }
    const program = child;
    program.stdout?.on("data", (chunk: Buffer) => receive("stdout", chunk));
    program.stderr?.on("data", (chunk: Buffer) => receive("stderr", chunk));
    // A pipe that fails ends its stream (the close follows); the error is never left unhandled in the backend.
    program.stdout?.on("error", () => undefined);
    program.stderr?.on("error", () => undefined);
    program.once("spawn", () => { spawned = true; });
    program.once("error", error => { launchError = errorText(error); if (!spawned) { closed = true; sawExit(); finish(); } });
    program.once("exit", (code, signal) => {
      exited = true; exitCode = code; exitSignal = signal; sawExit();
      // The output ends once every process holding it let go; one that left the process tree could hold it forever.
      drainTimer = setTimeout(() => { if (closed) return; output.heldOpen = true; closed = true; finish(); }, outputDrainMs);
      drainTimer.unref();
    });
    program.once("close", (code, signal) => { closed = true; exited = true; exitCode = code; exitSignal = signal; sawExit(); finish(); });
    await Promise.race([ended, new Promise<void>(resolve => { const check = () => (spawned || closed ? resolve() : setTimeout(check, 5)); check(); })]);
    if (!spawned) {
      await ended;
      release();
      return this.finish(record, { launchError: launchError ?? "the process did not start", before, located });
    }

    const launchedAt = Date.now();
    record.pid = program.pid ?? null;
    record.launchedAt = new Date(launchedAt).toISOString();
    record.deadlineAt = new Date(launchedAt + record.limits.timeoutMs).toISOString();
    record.status = "running";
    const live: LiveRun = { root: this.store.root, execId: this.execId, record, deadline: launchedAt + record.limits.timeoutMs, store: this.store, ended: false, writes: Promise.resolve(),
      write: next => {
        const write = live.writes.catch(() => undefined).then(() => this.store.writeJson(this.paths.record, next));
        live.writes = write;
        return write;
      } };
    this.live = live;
    LIVE.set(liveKey(this.store.root, this.execId), live);
    try {
      try { await live.write(structuredClone(record)); }
      catch (error) { this.notes.push(`The start of the run could not be added to its record (${errorText(error)}); the run went on and its end is recorded below.`); }

      const onAbort = () => {
        const control = userControlOf(this.operation.signal.reason);
        stop("cancelled", control === "pause" ? "The user paused the run while the program was running (user cancelled)"
          : control === "stop" ? "The user stopped the run while the program was running (user cancelled)" : `The run was cancelled (user cancelled: ${errorText(this.operation.signal.reason ?? "cancelled")})`);
      };
      this.operation.signal.addEventListener("abort", onAbort, { once: true });
      if (this.operation.signal.aborted) onAbort();
      // Disk protection while the program runs (M11a review, chunk 6): the free space and what the run added to its working
      // directory and local directories, measured from the start every DISK_CHECK_MS (or pollMs when shorter), one check at a
      // time, the next no sooner than twice the last one's duration (a large working directory is not walked without pause).
      const disk = this.workingLimits(record);
      const envDirectory = this.absolute(this.paths.env);
      const watch = { busy: false, next: 0 };
      const checkDisk = async () => {
        const began = Date.now();
        try {
          const free = await (this.options.freeSpace ?? freeBytes)(located.cwd).catch(() => null);
          if (free !== null && free < disk.freeSpaceFloorBytes) {
            stop("output_limit", `The free space on the disk that holds this task fell to ${count(free)} bytes while the program ran, below the ${count(disk.freeSpaceFloorBytes)} bytes kept free for the task's own records (disk protection)`, true);
            return;
          }
          const growth = await workingGrowth(located.cwd, before, envDirectory, this.startedAt ?? launchedAt, disk, true);
          const over = this.diskOver(record, growth, disk);
          if (over) stop("output_limit", over, true);
        } finally { watch.busy = false; watch.next = Date.now() + Math.max(diskCheckMs, 2 * (Date.now() - began)); }
      };
      const diskCheckMs = Math.min(pollMs, DISK_CHECK_MS);
      const diskTick = () => {
        if (exited || closed || stopping.reason || watch.busy || Date.now() < watch.next) return;
        watch.busy = true;
        void checkDisk().catch(() => undefined);
      };
      const diskTimer = setInterval(diskTick, diskCheckMs);
      diskTick();
      const monitor = setInterval(() => {
        if (exited || closed || stopping.reason) return;
        if (Date.now() >= live.deadline) stop("timed_out", `The run reached its time limit of ${count(record.limits.timeoutMs)} ms${record.extensions.length ? ` (with ${record.extensions.length} extension${record.extensions.length === 1 ? "" : "s"})` : ""}`);
      }, pollMs);
      try {
        await Promise.race([ended, (async () => { while (!stopping.reason && !closed) await delay(pollMs); })()]);
        if (stopping.reason && !closed) {
          await stopping.terminated;
          // The end is confirmed by the process's exit; its output then ends within the drain time (above).
          const waited = await Promise.race([exitSeen.then(() => true), delay(terminationWaitMs).then(() => false)]);
          if (!waited) {
            program.unref();
            release();
            return this.finish(record, { stopReason: stopping.reason, unconfirmed: true, before, located, output });
          }
        }
        await ended;
      } finally {
        clearInterval(monitor);
        clearInterval(diskTimer);
        this.operation.signal.removeEventListener("abort", onAbort);
      }
      release();
      return this.finish(record, { stopReason: stopping.reason, exitCode, exitSignal, launchError: spawned ? null : launchError, before, located, output });
    } finally {
      release();
      LIVE.delete(liveKey(this.store.root, this.execId));
    }
  }

  /**
   * The end of a run: the exit, the output (bounded to the output limit), the files it produced, registered as program
   * output, the final record, and the result for the model. Used after a live run and by reconcile.
   */
  private async finish(record: ExecutionRecord, ended: {
    launchError?: string | null; stopReason?: StopReason | null; unconfirmed?: boolean; exitCode?: number | null; exitSignal?: string | null;
    before: { files: Inventory; complete: boolean; note?: string } | null; located: { cwd: string } | null; reconciled?: "ended_while_stopped" | "interrupted";
    /** The output as this process received it (a live run); absent after a restart, when only the files are known. */
    output?: OutputAccount;
  }): Promise<ToolResult> {
    const final: ExecutionRecord = { ...record, endedAt: this.now(), exitCode: ended.exitCode ?? record.exitCode, exitSignal: ended.exitSignal ?? record.exitSignal };
    final.exitMarker = await this.store.readOptionalJson<{ exitCode: number; how: string }>(this.paths.marker).catch(() => null);
    if (ended.reconciled === "ended_while_stopped" && final.exitMarker) final.exitCode = final.exitMarker.exitCode;
    const outputLimit = record.limits.outputBytes || 1;
    const stdout = await readPrefix(this.absolute(this.paths.stdout), outputLimit);
    const stderr = await readPrefix(this.absolute(this.paths.stderr), Math.max(0, outputLimit - (stdout?.bytes.length ?? 0)));
    const received = ended.output;
    final.stdout = { path: this.paths.stdout, bytes: stdout?.size ?? null, ...(received ? { receivedBytes: received.stdout.received } : {}) };
    final.stderr = { path: this.paths.stderr, bytes: stderr?.size ?? null, ...(received ? { receivedBytes: received.stderr.received } : {}) };
    const overLimit = received ? received.stdout.received + received.stderr.received > outputLimit : true;
    let status: ExecutionStatus;
    let head: string;
    const ran = `${record.entrypoint}${record.args.length ? ` ${JSON.stringify(record.args)}` : ""}`;
    const duration = record.launchedAt && !ended.reconciled ? ` after ${seconds(Date.now() - Date.parse(record.launchedAt))}` : "";
    if (ended.launchError) { status = "failed"; head = `Python could not be started for ${ran}: ${ended.launchError}. Nothing ran.`; }
    else if (ended.reconciled === "interrupted") { status = "interrupted"; head = `Execution interrupted: the engine stopped (a restart or a crash) while ${ran} was running, so the run did not end normally; its output so far is below. It is not run again automatically; request it again if it is still needed.`; }
    else if (ended.stopReason) {
      status = ended.unconfirmed ? "interrupted" : ended.stopReason.status;
      head = `${ended.stopReason.text}; the program ${ran} was ended${duration} (its process tree was terminated${ended.unconfirmed ? `, but its end was not confirmed within ${count(this.tools.internals.terminationWaitMs)} ms` : ""}). The output it wrote up to then is below.`;
      if (ended.stopReason.status === "timed_out" || ended.stopReason.status === "output_limit")
        this.limits.push(limitApplied("python-output-limit", `${ended.stopReason.text}; the run was ended.`));
    } else if (final.exitCode === 0) { status = "completed"; head = `Python ran ${ran} and exited with code 0${duration}${ended.reconciled === "ended_while_stopped" ? " (it ended while the engine was stopped and was registered at the restart)" : ""}.`; }
    else { status = "failed"; head = `Python ran ${ran} and exited with ${final.exitCode === null ? `signal ${final.exitSignal ?? "(unknown)"}` : `code ${final.exitCode}`}${duration}${ended.reconciled === "ended_while_stopped" ? " (it ended while the engine was stopped and was registered at the restart)" : ""}; the exit code alone does not say what went wrong: read the output below.`; }
    final.status = status;

    // Files the run created or changed in the working directory: registered as program output of this run.
    const found = ended.before && ended.located && !ended.launchError ? await this.produced(ended.located.cwd, ended.before) : { files: [] as ProducedFile[], removed: [] as string[], removedCount: 0, note: undefined };
    const produced = found.files;
    const registered = await this.register(produced, record);
    final.produced = produced;
    const disk = this.workingLimits(record);
    const where = `${record.workingDirectory}/ and its local directories (${this.paths.env}/)`;
    if (ended.before && ended.located && !ended.launchError) {
      // M11a review, chunk 6: what the run added, as measured at its end (a run may end before a walk while it ran saw it).
      const growth = await workingGrowth(ended.located.cwd, ended.before, this.absolute(this.paths.env), this.startedAt ?? (record.launchedAt ? Date.parse(record.launchedAt) : Date.now()), disk, false);
      final.workingArea = { bytesAdded: growth.bytes, filesCreated: growth.files, complete: growth.complete };
      const over = ended.stopReason?.disk ? null : this.diskOver(record, growth, disk);
      if (over) this.notes.push(`${over}, as measured once the program had ended (it ended before a check while it ran could end it); the files stay where they are.`);
    }
    if (ended.stopReason?.disk) this.notes.push(`The files the program wrote stay in ${where}; nothing was removed.`);
    if (found.removedCount) {
      final.removed = found.removed;
      final.removedCount = found.removedCount;
      this.notes.push(`Files of ${record.workingDirectory}/ that were there before the run and are gone after it: ${listed(found.removed, found.removedCount)}.`);
    }
    if (received) {
      // What was kept is at most the output limit (M11a review, chunk 5): the files hold what the result shows.
      if (overLimit)
        this.notes.push(`The output shown is cut at the output limit of ${count(outputLimit)} bytes: the program wrote ${count(received.stdout.received)} bytes to standard output and ${count(received.stderr.received)} bytes to standard error, and only the first ${count(outputLimit)} bytes of the two together were kept (${count(received.stdout.kept)} in ${this.paths.stdout}, ${count(received.stderr.kept)} in ${this.paths.stderr}); the rest was not saved.`);
      for (const [label, name] of [["standard output", "stdout"], ["standard error", "stderr"]] as const)
        if (received[name].failure) this.notes.push(`Its ${label} could not be written to ${this.paths[name]} after the first ${count(received[name].kept)} bytes (${received[name].failure}); what the program wrote to it after that was not saved.`);
      if (received.heldOpen)
        this.notes.push(`A process the program started kept its standard output or standard error open after the program ended (it left the program's process tree and may still be running); the output was read for ${count(this.tools.internals.outputDrainMs)} ms after the program ended, and what came after that was not saved.`);
    } else {
      const cut = (stdout && stdout.size > stdout.bytes.length) || (stderr && stderr.size > stderr.bytes.length);
      if (cut) this.notes.push(`The output shown is cut at the output limit of ${count(outputLimit)} bytes (its files hold standard output ${count(stdout?.size ?? 0)} bytes, standard error ${count(stderr?.size ?? 0)} bytes).`);
    }
    if (ended.before?.note || found.note) this.notes.push(`Produced files are found by comparing the working directory before and after the run; ${ended.before?.note ?? found.note}, so a file there may be missing from the list.`);
    if (!ended.launchError && ended.located === null) this.notes.push("The working directory could not be resolved after the run, so the files it produced could not be listed.");
    final.summary = head;
    // M12a part A: the notes of the registration (which registered bytes the run replaced and where they are kept, the copies it
    // could not keep) are kept in the record too, so that its receipt and a result given again from it say them.
    final.notes = [...record.notes, ...this.notes, ...registered.notes];
    if (ended.reconciled) final.reconciledAt = this.now();
    // M12a part A (decision D4): the receipt written from this record once it is written.
    final.receipt = this.paths.receipt;
    // Program output whose registration could not be written is registered before the task's next request (settleRecords).
    if (unregistered(final)) {
      const key = liveKey(this.store.root, "");
      PENDING_REGISTRATIONS.set(key, (PENDING_REGISTRATIONS.get(key) ?? new Set<string>()).add(this.execId));
    }
    const live = this.live;
    if (live) live.ended = true;
    let written = false;
    try { await (live ? live.write(final) : this.store.writeJson(this.paths.record, final)); written = true; }
    catch (error) {
      HELD_RECORDS.set(liveKey(this.store.root, this.execId), final);
      this.notes.push(`The end of the run could not be written to its record ${this.paths.record} (${errorText(error)}); it is written before the next program run of this task.`);
    }
    // A held record gets its receipt when it is written (writeHeldExecutionRecords).
    const receiptFailure = written ? await writeReceipt(this.store, final) : null;
    if (receiptFailure) this.notes.push(`Its receipt ${this.paths.receipt} could not be written (${receiptFailure}); it is written before the task's next request.`);

    const limitsLine = `Limits: time ${count(record.limits.timeoutMs)} ms${record.limits.requestedTimeoutMs !== null && record.limits.requestedTimeoutMs > record.limits.configuredTimeoutMs ? ` (the ${count(record.limits.requestedTimeoutMs)} ms requested is above the task's program time limit)` : ""}, output ${count(outputLimit)} bytes`
      + `, files added in ${record.workingDirectory}/ and its local directories ${count(disk.bytes)} bytes and ${count(disk.files)} new files, free space kept on the task's disk ${count(disk.freeSpaceFloorBytes)} bytes.`;
    const describe = (file: ProducedFile) => file.sameAs
      ? `${file.path} (${count(file.bytes)} bytes, the bytes it is registered with: it keeps its registration as ${file.sameAs.origin}${file.sameAs.recordPath ? ` by ${file.sameAs.recordPath}` : ""})`
      : `${file.path} (${count(file.bytes)} bytes${file.registered ? "" : `, not registered${file.note ? `: ${file.note}` : ""}`})`;
    const producedLine = produced.length
      ? `Files it created or changed in ${record.workingDirectory}/: ${produced.map(describe).join(", ")}.`
      : `It created or changed no file in ${record.workingDirectory}/.`;
    const summary = [head, limitsLine, ended.launchError ? "" : producedLine, `Execution record: ${this.paths.record}.`, ...registered.notes, ...this.notes].filter(Boolean).join(" ");
    const output = ended.launchError ? undefined
      : `${showOutput("standard output", stdout, received?.stdout.received, overLimit)}${showOutput("standard error", stderr, received?.stderr.received, overLimit)}`;
    const outcome: ToolResult["outcome"] = status === "completed" ? "completed" : status === "cancelled" ? "cancelled" : status === "interrupted" ? "interrupted" : "failed";
    return {
      outcome, summary, ...(output !== undefined ? { output } : {}),
      files: [this.paths.record, ...(ended.launchError ? [] : [this.paths.stdout, this.paths.stderr]), ...produced.map(file => file.path)],
      ...(this.limits.length ? { limits: [...new Set(this.limits.map(limit => limit.checkId))] } : {}),
    };
  }

  /**
   * New or changed files of the working directory (bounded), as task paths, with their sha256 (files within the registration
   * bounds); and the files of the inventory before the run that are gone after it (M11a review, chunk 6; only when the
   * inventory after the run is complete, at most REGISTER_FILE_LIMIT named).
   */
  private async produced(cwd: string, before: { files: Inventory; complete: boolean }): Promise<{ files: ProducedFile[]; removed: string[]; removedCount: number; note?: string }> {
    const after = await inventory(cwd);
    const root = await realpathNative(this.store.root).catch(() => this.store.root);
    const taskPath = (name: string) => path.relative(root, path.join(cwd, name)).split(path.sep).join("/");
    const files: ProducedFile[] = [];
    let total = 0;
    for (const [name, stamp] of after.files) {
      const previous = before.files.get(name);
      if (previous && previous.size === stamp.size && previous.mtimeMs === stamp.mtimeMs && previous.ctimeMs === stamp.ctimeMs) continue;
      const change = previous ? "changed" as const : "created" as const;
      if (files.length >= REGISTER_FILE_LIMIT) { files.push({ path: taskPath(name), bytes: stamp.size, sha256: null, registered: false, change, note: `more than ${REGISTER_FILE_LIMIT} files were produced` }); continue; }
      // A hard link shares its bytes with another file (anywhere, even outside the task): they are not this run's output (the v4
      // execution refused hard-linked output; M11a review, chunk 6).
      if ((stamp.links ?? 1) > 1) { files.push({ path: taskPath(name), bytes: stamp.size, sha256: null, registered: false, change, note: "a hard link: its bytes are shared with another file, so they are not registered as this run's output" }); continue; }
      if (stamp.size > REGISTER_FILE_BYTES || total + stamp.size > REGISTER_TOTAL_BYTES) {
        files.push({ path: taskPath(name), bytes: stamp.size, sha256: null, registered: false, change, note: `larger than the registration bound (${count(REGISTER_FILE_BYTES)} bytes per file, ${count(REGISTER_TOTAL_BYTES)} per run)` });
        continue;
      }
      total += stamp.size;
      files.push({ path: taskPath(name), bytes: stamp.size, sha256: null, registered: false, change });
    }
    const gone = after.complete ? [...before.files.keys()].filter(name => !after.files.has(name)) : [];
    return { files, removed: gone.slice(0, REGISTER_FILE_LIMIT).map(taskPath), removedCount: gone.length, ...(after.note ? { note: after.note } : {}) };
  }

  /**
   * Registers produced files as program output linked to the record (bytes are on disk; provenance.ts holds a line it cannot write).
   * own: this run's record (the copy of its script it kept when it started, M12a review finding 16).
   */
  private async register(files: ProducedFile[], own: ExecutionRecord): Promise<{ notes: string[] }> {
    const registrations: Registration[] = [];
    for (const file of files) {
      if (file.note) continue;
      const bytes = await this.store.readBytes(file.path).catch(() => null);
      if (!bytes) { file.note = "it could not be read after the run"; continue; }
      file.sha256 = sha256(bytes);
      file.bytes = bytes.length;
      registrations.push({ path: file.path, origin: "program_output", requestedBy: this.requestedBy, bytes, execution: { recordPath: this.paths.record },
        operation: { opId: this.operation.opId, tool: "python", ...(this.requestedBy === "model" ? { callId: this.operation.callId, stageId: this.operation.stageId } : {}) } });
    }
    if (!registrations.length) return { notes: [] };
    // M11a review, chunk 6: a file whose bytes are those of its registration in use keeps it (provenance.ts registerProgramOutput).
    let outcome: Awaited<ReturnType<typeof registerProgramOutput>>;
    try { outcome = await registerProgramOutput(this.store, registrations, this.now()); }
    catch (error) {
      if (!(error instanceof StorageIoError)) throw error;
      outcome = { registered: [], kept: [], replaced: [], failure: new RecordNotWritten("run/files.jsonl", registrations.map(item => item.path), error) };
    }
    const notes: string[] = [];
    for (const file of files) {
      if (file.note || !file.sha256) continue;
      const kept = outcome.kept.find(item => item.path === file.path);
      // A registration kept that is this run's own (written before a crash, when its end is registered again after a restart) is its registration.
      if (kept && kept.origin === "program_output" && kept.execution?.recordPath === this.paths.record) file.registered = true;
      else if (kept) file.sameAs = { fileId: kept.fileId, origin: kept.origin, ...(kept.execution?.recordPath ? { recordPath: kept.execution.recordPath } : {}) };
      else file.registered = !outcome.failure?.paths.includes(file.path);
    }
    // M12a part A: copies of the bytes this run left in the files it registered.
    notes.push(...await this.keepOutputs(files, registrations));
    // The registered bytes this run replaced, and where they are kept (M12a part A: the run that wrote them kept a copy; bytes of
    // another origin are not copied, decision D6).
    if (outcome.replaced.length) {
      const earlier: string[] = [];
      for (const item of outcome.replaced) earlier.push(`${item.path} (registered as ${item.origin}${item.execution?.recordPath ? ` by ${item.execution.recordPath}` : ""}; ${await this.whereKept(item, own)})`);
      notes.push(`It replaced the registered bytes of ${listed(earlier, earlier.length)}; their sha256 stays in run/files.jsonl.`);
    }
    if (outcome.failure)
      notes.push(`The registration of ${outcome.failure.paths.join(", ")} as program output could not be written (${outcome.failure.reason}); the files are kept and the registration is written before the task's next tool operation.`);
    return { notes };
  }

  /**
   * M12a part A (plan M12a item 1, "保留旧结果"; decision D5): a copy of the bytes this run left in each file it registered (or whose
   * registration line is waiting to be written), from the bytes read for the registration, at run/executions/<execId>/outputs/<task
   * path> (keptAt): a later run or write may replace the file. A file not registered (beyond the registration bounds, a hard link,
   * not readable) or that kept an earlier registration (sameAs) is not copied; the registration bounds bound the copies too (at most
   * REGISTER_FILE_LIMIT files and 256 MiB per run). When keeping them would leave less than the free-space floor on the task's
   * disk, or a copy cannot be written, no copy is kept (notKept says why) and the result says so; nothing pauses.
   */
  private async keepOutputs(files: ProducedFile[], registrations: readonly Registration[]): Promise<string[]> {
    const bytesOf = new Map(registrations.map(item => [item.path, item.bytes]));
    const keep = files.filter(file => file.sha256 && !file.note && !file.sameAs && bytesOf.has(file.path));
    if (!keep.length) return [];
    const total = keep.reduce((sum, file) => sum + bytesOf.get(file.path)!.length, 0);
    const floor = this.tools.internals.workingLimits.freeSpaceFloorBytes;
    const free = await (this.options.freeSpace ?? freeBytes)(this.store.root).catch(() => null);
    if (free !== null && free - total < floor) {
      const why = `the disk that holds this task has ${count(free)} bytes free, and copies of ${count(total)} bytes would leave less than the ${count(floor)} bytes kept free for the task's own records (disk protection)`;
      for (const file of keep) file.notKept = why;
      return [`No copy of the bytes it left in the files it produced was kept: ${why}; the files themselves are registered as usual.`];
    }
    const failed: string[] = [];
    for (const file of keep) {
      const target = outputCopyPath(this.execId, file.path);
      try { await this.store.writeText(target, bytesOf.get(file.path)!); file.keptAt = target; }
      catch (error) {
        if (!(error instanceof StorageIoError)) throw error;
        file.notKept = `the copy could not be written (${errorText(error)})`;
        failed.push(file.path);
      }
    }
    return failed.length ? [`No copy of the bytes it left in ${listed(failed, failed.length)} could be kept (the execution record says why); the files themselves are registered as usual.`] : [];
  }

  /**
   * Where the bytes of a registration this run replaced are kept (M12a part A), in words: a copy that cannot be looked up now is
   * not said to be off the disk (second review, finding 6, as request.ts says of a file it could not read). M12a review: this run's
   * own script, replaced with the bytes it started from, is in the copy this run kept when it started (finding 16: whatever its
   * origin, the note said "this run keeps no copy of those bytes"); the record of the run that wrote them is its final record as
   * this process holds it when it could not be written yet (HELD_RECORDS), and only a record made before copies were kept (no copy
   * of its script) is said to be one (finding 15: a run of this build whose final record is not written yet was said to be one).
   */
  private async whereKept(replaced: RegisteredFile, own: ExecutionRecord): Promise<string> {
    const at = async (copy: string, what: string) => {
      const there = await this.store.exists(copy).catch(() => null);
      return there ? `those bytes are kept at ${copy}${what}` : there === false ? `a copy of those bytes was kept at ${copy}${what}, which is not on disk now`
        : `a copy of those bytes was kept at ${copy}${what}; whether it is on disk could not be checked now`;
    };
    if (own.entrypointCopy && replaced.path === own.entrypoint && replaced.sha256 === own.entrypointCopy.sha256)
      return at(own.entrypointCopy.path, " (the copy of this run's script as it started)");
    const recordPath = replaced.execution?.recordPath;
    if (replaced.origin !== "program_output" || !recordPath)
      return "this run keeps no copy of those bytes: a run keeps copies only of its own script and of the files it registers";
    const execId = execIdOfRecordPath(recordPath);
    const held = execId ? HELD_RECORDS.get(liveKey(this.store.root, execId)) : undefined;
    const earlier = held ?? await this.store.readOptionalJson<ExecutionRecord>(recordPath).catch(() => undefined);
    if (earlier === undefined) return `whether the run that wrote them kept a copy could not be read now (its record ${recordPath})`;
    if (!earlier) return `no copy of those bytes is known (its record ${recordPath} is not on disk)`;
    const file = earlier.produced?.find(item => item.path === replaced.path && item.sha256 === replaced.sha256);
    if (file?.keptAt) return at(file.keptAt, "");
    if (file?.notKept) return `no copy of those bytes is kept (${file.notKept})`;
    if (!earlier.entrypointCopy) return "no copy of those bytes is kept (the run that wrote them was recorded before copies were kept)";
    if (!isFinalExecutionStatus(earlier.status)) return "the final record of the run that wrote them is not written yet, so whether that run kept a copy of those bytes is not known here";
    return "the record of the run that wrote them names no copy of those bytes";
  }

  /**
   * After a restart: the operation's record says running and no result was saved. A run whose record holds its end (the
   * engine stopped before saving the result) is registered as usual; a run whose program wrote exit.json ended by itself
   * while the engine was stopped and is registered as completed or failed; any other is interrupted and returned with the
   * output it wrote so far. A program still alive under the recorded process id (named by its own command line) is ended
   * first; a process id now used by another process is never touched. Nothing is started again. Given without absolute paths.
   */
  async reconcile(): Promise<ToolResult | null> {
    const result = await this.reconcileRecord();
    return result && this.given(result);
  }

  private async reconcileRecord(): Promise<ToolResult | null> {
    const held = HELD_RECORDS.get(liveKey(this.store.root, this.execId));
    if (held) {
      try { await this.store.writeJson(this.paths.record, held); HELD_RECORDS.delete(liveKey(this.store.root, this.execId)); } catch { /* reported below from the held record */ }
    }
    const live = LIVE.get(liveKey(this.store.root, this.execId));
    let record: ExecutionRecord | null;
    try { record = held ?? await this.store.readOptionalJson<ExecutionRecord>(this.paths.record); }
    catch (error) {
      return { outcome: "interrupted", summary: `Execution interrupted: the engine stopped while this operation was running, and its execution record ${this.paths.record} cannot be read (${errorText(error)}); whether the program ran is not known. It is not run again automatically; request it again if it is still needed.` };
    }
    if (!record) return { outcome: "interrupted", summary: "Execution interrupted: the engine stopped before this program run was registered, so the program was not started. It is not run again automatically; request it again if it is still needed." };
    const environmentProblem = await this.selectRecordedEnvironment(record);
    this.interpreter = record.interpreter?.path ?? null;
    if (live) {
      // A run of this process whose engine forgot it (a restart of the engine inside one process): it is ended, never waited for.
      if (live.record.pid) await (this.options.terminateTree ?? terminateProcessTree)(live.record.pid).catch(() => undefined);
      for (let waited = 0; LIVE.has(liveKey(this.store.root, this.execId)) && waited < this.tools.internals.terminationWaitMs; waited += 50) await delay(50);
      record = await this.store.readOptionalJson<ExecutionRecord>(this.paths.record).catch(() => record) ?? record;
    }
    // Even an invalid saved path cannot exempt a process this runtime already
    // owns from cancellation. Never use the disk record's PID for that cleanup.
    if (environmentProblem) return { outcome: "interrupted", summary: environmentProblem };
    const before = await this.store.readOptionalJson<InventoryFile>(this.paths.inventory).catch(() => null);
    const inventoryBefore = before ? { files: new Map(before.entries.map(([name, size, mtimeMs, ctimeMs]) => [name, { size, mtimeMs, ctimeMs }])) as Inventory, complete: before.complete, note: before.note } : null;
    let cwd: string | null;
    try { cwd = await realpathNative(path.join(this.store.root, ...record.workingDirectory.split("/"))); } catch { cwd = null; }
    if (isFinalExecutionStatus(record.status)) {
      // The run had ended and its record says so; the engine stopped before it saved the result. Registered as usual.
      return this.finalRecordResult(record);
    }
    this.notes.push("This run was reconciled with its record after the engine restarted.");
    if (record.pid !== null) {
      const naming = await (this.options.processNaming ?? processNaming)(record.pid, this.absolute(this.paths.marker)).catch(() => "unknown" as const);
      if (naming === "named") {
        await (this.options.terminateTree ?? terminateProcessTree)(record.pid).catch(() => undefined);
        this.notes.push(`Its program was still running under process id ${record.pid} after the restart; its process tree was ended.`);
      } else if (naming === "unknown") this.notes.push(`Whether process id ${record.pid} still runs this program could not be checked; it was not ended.`);
      else if (naming === "other") this.notes.push(`Process id ${record.pid} is now used by another process; it was not touched.`);
    }
    const marker = await this.store.readOptionalJson<{ exitCode: number; how: string }>(this.paths.marker).catch(() => null);
    const ended = marker ? "ended_while_stopped" as const : "interrupted" as const;
    return this.finish(record, { exitCode: marker?.exitCode ?? null, before: inventoryBefore, located: cwd ? { cwd } : null, reconciled: ended });
  }

  /**
   * The result of a run whose final record is on disk: its output, and its produced files registered when a line is missing.
   * note: how the result was found (default: the engine stopped after the run had ended). Given without absolute paths.
   */
  async resultOfFinalRecord(record: ExecutionRecord, note?: string): Promise<ToolResult> {
    const environmentProblem = await this.selectRecordedEnvironment(record);
    if (environmentProblem) return { outcome: "interrupted", summary: environmentProblem };
    this.interpreter = record.interpreter?.path ?? null;
    return this.given(await this.finalRecordResult(record, note));
  }

  private async selectRecordedEnvironment(record: ExecutionRecord): Promise<string | null> {
    const relative = record.execId === this.execId ? recordedExecutionEnvironmentPath(this.execId, record.environment?.localDirectories) : null;
    if (relative === null) return "Execution interrupted: the saved local environment path is not this execution's recognised legacy or compact path. Nothing was restarted or relocated.";
    try { await checkRecordedEnvironment(this.store.root, relative); }
    catch { return "Execution interrupted: the saved local environment directory is redirected or cannot be checked safely. Nothing was restarted or relocated."; }
    this.paths.env = relative;
    return null;
  }

  private async finalRecordResult(record: ExecutionRecord, note = "The run had ended before the engine stopped; its result is given from its record."): Promise<ToolResult> {
    const notes: string[] = [note];
    try {
      const { registered, missing } = await registerMissingOutput(this.store, record, this.now());
      if (registered.length) notes.push(`Its program output ${registered.join(", ")} was registered now.`);
      if (missing.length) {
        notes.push(`The registration of its program output ${missing.join(", ")} could not be written; it is written before the task's next request.`);
        const key = liveKey(this.store.root, "");
        PENDING_REGISTRATIONS.set(key, (PENDING_REGISTRATIONS.get(key) ?? new Set<string>()).add(this.execId));
      }
    } catch (error) { notes.push(`Its program output could not be checked against the file registry now (${errorText(error)}).`); }
    // M12a part A: a receipt the record names that is missing or out of date (the process stopped between the record and its
    // receipt) is written now; a record written before M12a names none.
    const receiptFailure = await writeReceipt(this.store, record).catch((error: unknown) => errorText(error));
    if (receiptFailure) notes.push(`Its receipt ${this.paths.receipt} could not be written now (${receiptFailure}); it is written before the task's next request.`);
    const outputLimit = record.limits.outputBytes || 1;
    const stdout = await readPrefix(this.absolute(this.paths.stdout), outputLimit);
    const stderr = await readPrefix(this.absolute(this.paths.stderr), Math.max(0, outputLimit - (stdout?.bytes.length ?? 0)));
    const overLimit = record.status === "output_limit" || (record.stdout.receivedBytes ?? 0) + (record.stderr.receivedBytes ?? 0) > outputLimit;
    const outcome: ToolResult["outcome"] = record.status === "completed" ? "completed" : record.status === "cancelled" ? "cancelled" : record.status === "interrupted" ? "interrupted" : "failed";
    const limits = record.status === "timed_out" || record.status === "output_limit" ? [limitApplied("python-output-limit", record.summary).checkId] : [];
    return {
      outcome, summary: [record.summary, ...record.notes, ...notes, `Execution record: ${this.paths.record}.`].join(" "),
      ...(record.status === "not_started" ? {} : { output: `${showOutput("standard output", stdout, record.stdout.receivedBytes, overLimit)}${showOutput("standard error", stderr, record.stderr.receivedBytes, overLimit)}` }),
      files: [this.paths.record, ...(record.status === "not_started" ? [] : [this.paths.stdout, this.paths.stderr]), ...record.produced.map(file => file.path)],
      ...(limits.length ? { limits } : {}),
    };
  }
}
