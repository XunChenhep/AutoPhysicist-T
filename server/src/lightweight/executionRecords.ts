// Where program execution records live (run/executions/<execId>/; implementation plan M11a item 1) and the fields of a record
// that the request materials read. The executor (tools/python.ts) writes the records; the records summary names them; since the
// M11a review fix (batch 2) the material part "programs" (materials.ts) gives a reviewing stage the program runs of the stage it
// reviews. Constants and types only: the modules that advance the run and decide its branches never import the executor
// (importRules.test.ts), and nothing read here decides whether or where the run goes on.
//
// M12a part A (implementation plan M12a item 1: keep earlier programs and earlier results; decisions D4, D5): beside its record a
// run keeps a copy of its script as it started (source/<task path of the script>), a copy of the bytes it left in each file it
// registered (outputs/<task path of the file>) and a receipt of what it produced (receipt.md, written by the executor from the
// final record: facts only, no absolute path of the machine). Records written before M12a have none of them; every field that
// names them is optional.
//
// M12a part A review (coordinator's finding 2): the masking of absolute paths (withoutAbsolutePaths) lives here, beside the
// records it was written for, so that the request materials can mask a lookup failure they list without importing the executor.

export const EXECUTIONS_DIRECTORY = "run/executions";
/**
 * What is said of a run recorded before copies were kept (M12a part A, decision D7), in place of "not kept": write_file keeps the
 * versions it replaced, so the bytes such a run started from are not claimed to be lost (the script's label, the run's receipt).
 */
export const BEFORE_COPIES = "recorded before copies were kept; write_file keeps the versions it replaced under history/working/";
/** An execution id (the operation id of the run, `${callId}-op-NN` for a model request) as a directory name. */
export const EXEC_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,160}$/;

export function executionPaths(execId: string) {
  const dir = `${EXECUTIONS_DIRECTORY}/${execId}`;
  return {
    dir, record: `${dir}/record.json`, stdout: `${dir}/stdout.txt`, stderr: `${dir}/stderr.txt`, marker: `${dir}/exit.json`, inventory: `${dir}/inventory-before.json`, env: `${dir}/env`,
    // M12a part A: the copies a run keeps and its receipt.
    source: `${dir}/source`, outputs: `${dir}/outputs`, receipt: `${dir}/receipt.md`,
  };
}

/** Where a run keeps the copy of its script as it started (M12a part A): source/ followed by the script's task path. */
export const sourceCopyPath = (execId: string, entrypoint: string) => `${executionPaths(execId).source}/${entrypoint}`;
/** Where a run keeps the copy of the bytes it left in a file it registered (M12a part A): outputs/ followed by the file's task path. */
export const outputCopyPath = (execId: string, relative: string) => `${executionPaths(execId).outputs}/${relative}`;
/** The execution id a record path names (run/executions/<execId>/record.json), or null. */
export function execIdOfRecordPath(recordPath: string | undefined): string | null {
  const match = typeof recordPath === "string" ? /^run\/executions\/([^/]+)\/record\.json$/.exec(recordPath) : null;
  return match && EXEC_ID_PATTERN.test(match[1]) ? match[1] : null;
}

/** A file a run created or changed in its working directory, as its execution record lists it (tools/python.ts writes it). */
export interface ProducedFile {
  path: string; bytes: number; sha256: string | null; registered: boolean; change: "created" | "changed"; note?: string;
  /**
   * M11a review, chunk 6: its bytes are those of its registration in use (the run wrote the same bytes again or only touched
   * it), so that registration is kept and it is not registered as this run's output (registered false, no note).
   */
  sameAs?: { fileId: string; origin: string; recordPath?: string };
  /**
   * M12a part A: where the copy of the bytes this run left in the file is kept (outputs/<task path>; its sha256 is sha256 above).
   * Absent when no copy was kept: in records written before M12a, for a file not registered or that kept an earlier registration,
   * and when the copy could not be kept (notKept says why).
   */
  keptAt?: string;
  notKept?: string;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** An absolute Windows path (a drive letter or a UNC share) up to the next blank or quote, without the punctuation that ends a clause. */
const ABSOLUTE_WINDOWS = /(?:\b[A-Za-z]:[\\/]|\\\\[^\\\s]+\\)[^\s'"`<>|]*?(?=[).,;:\]]*(?:[\s'"`<>|]|$))/g;
/** An absolute POSIX path after a blank, a quote, a bracket or "=", likewise. */
const ABSOLUTE_POSIX = /(^|[\s'"`(=[])\/(?=[^\s/])[^\s'"`()<>[\]]*?(?=[).,;:\]]*(?:[\s'"`()<>[\]]|$))/g;
/**
 * An absolute path in quotes, up to its closing quote on the same line, blanks included (M12a part A second review, finding 3: a
 * directory whose name holds a blank left its tail behind). Node's file-system messages and Python's tracebacks quote the paths.
 */
const QUOTED_ABSOLUTE = /(['"])((?:\b[A-Za-z]:[\\/]|\\\\[^\\\s'"]+\\|\/(?=[^\s/'"]))[^\r\n]*?)\1/g;

/**
 * Text without the absolute paths of this machine (M12a part A, decision D4: the record keeps the interpreter's path and error
 * texts may name absolute paths): a path inside the task becomes its task path, the interpreter's path "<the interpreter>",
 * and any other absolute path "<a path outside the task>". On Windows letter case and either slash are matched. A quoted path is
 * taken whole, to its closing quote (second review, finding 3); one not quoted ends at a blank. Used for the receipts and the
 * results of program runs (tools/python.ts) and, from the part A review, for a lookup failure the request materials list (request.ts).
 */
export function withoutAbsolutePaths(text: string, taskRoots: readonly string[], interpreter: string | null): string {
  const flags = process.platform === "win32" ? "gi" : "g";
  const forms = (value: string) => [...new Set([value, value.replaceAll("\\", "/"), value.replaceAll("/", "\\")])].sort((a, b) => b.length - a.length);
  const same = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
  const roots = taskRoots.map(root => root.replace(/[\\/]+$/, "").replaceAll("\\", "/")).sort((a, b) => b.length - a.length);
  // One quoted absolute path, whole: the interpreter, the task directory, a task path, or a path outside the task.
  const one = (absolute: string): string => {
    const slashed = absolute.replaceAll("\\", "/");
    if (interpreter && same(slashed, interpreter.replaceAll("\\", "/"))) return "<the interpreter>";
    for (const root of roots) {
      if (same(slashed, root)) return "<the task directory>";
      if (same(slashed.slice(0, root.length + 1), `${root}/`)) return slashed.slice(root.length + 1);
    }
    return "<a path outside the task>";
  };
  let result = text.replace(QUOTED_ABSOLUTE, (_whole, quote: string, inner: string) => `${quote}${one(inner)}${quote}`);
  if (interpreter) for (const form of forms(interpreter)) result = result.replace(new RegExp(escapeRegExp(form), flags), "<the interpreter>");
  for (const root of [...taskRoots].sort((a, b) => b.length - a.length)) for (const form of forms(root.replace(/[\\/]+$/, ""))) {
    // A path inside the task as its task path, with forward slashes.
    result = result.replace(new RegExp(`${escapeRegExp(form)}[\\\\/]([^\\s'"\`<>|]*)`, flags), (_whole, rest: string) => rest.replaceAll("\\", "/"));
    result = result.replace(new RegExp(escapeRegExp(form), flags), "<the task directory>");
  }
  return result.replace(ABSOLUTE_WINDOWS, "<a path outside the task>").replace(ABSOLUTE_POSIX, "$1<a path outside the task>");
}

/** One argv value has a known boundary: spaces and literal quotes in an absolute
 * path belong to that value, rather than ending a path in general prose. No
 * shell quoting or JSON escaping is introduced before classification. */
export function withoutAbsoluteArgumentPaths(argument: string, taskRoots: readonly string[], interpreter: string | null): string {
  const assignment = /^(--?[^=\s]+)=(.*)$/s.exec(argument);
  const prefix = assignment ? `${assignment[1]}=` : "";
  const value = assignment ? assignment[2] : argument;
  const quote = /^(?:"([\s\S]*)"|'([\s\S]*)')$/.exec(value);
  const absolute = quote ? quote[1] ?? quote[2] : value;
  const windows = /^(?:[A-Za-z]:[\\/]|\\\\)/.test(absolute);
  if (!windows && !/^\/(?!\/)/.test(absolute)) return withoutAbsolutePaths(argument, taskRoots, interpreter);
  const slashed = (path: string) => windows ? path.replaceAll("\\", "/") : path;
  const same = (a: string, b: string) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  const path = slashed(absolute);
  let masked = "<a path outside the task>";
  if (interpreter && same(path, slashed(interpreter))) masked = "<the interpreter>";
  else for (const root of [...taskRoots].map(root => slashed(root).replace(/\/+$/, "")).sort((a, b) => b.length - a.length)) {
    if (same(path, root)) { masked = "<the task directory>"; break; }
    if (same(path.slice(0, root.length + 1), `${root}/`)) {
      const relative = path.slice(root.length + 1);
      let depth = 0;
      const escapesRoot = relative.split("/").some(component => {
        if (component === "..") return --depth < 0;
        if (component && component !== ".") depth++;
        return false;
      });
      // Check only lexical escape; keep an internal working/../input pointer
      // exactly as recorded. No file access or symlink resolution is implied.
      if (!escapesRoot) masked = relative;
      break;
    }
  }
  return `${prefix}${quote ? `${value[0]}${masked}${value[0]}` : masked}`;
}

/** The fields of an execution record (tools/python.ts ExecutionRecord) that the request materials use. */
export interface ProgramRunRecord {
  schemaVersion: 1;
  execId: string;
  requestedBy: "model" | "user";
  operation: { opId: string; callId?: string; stageId?: string };
  entrypoint: string;
  args: string[];
  /** Optional recorded launch facts; older records may not have these. Values are never reconstructed from today's environment. */
  workingDirectory?: string;
  command?: { flags: string[]; wrapper: "runpy"; wrapperSha256: string; shell: false };
  environment?: { inherited: string[]; set: string[]; blanked: string[]; localDirectories: string };
  limits?: { timeoutMs: number; requestedTimeoutMs: number | null; configuredTimeoutMs: number; outputBytes: number };
  extensions?: { at: string; additionalSeconds: number }[];
  status: string;
  registeredAt: string;
  launchedAt: string | null;
  endedAt: string | null;
  exitCode: number | null;
  exitSignal: string | null;
  /** receivedBytes: what the program wrote to the stream (M11a review, chunk 5; absent in earlier records and after a restart). */
  stdout: { path: string; bytes: number | null; receivedBytes?: number };
  stderr: { path: string; bytes: number | null; receivedBytes?: number };
  /** sha256 of the entrypoint's bytes when the run was about to start (records from the M11a review fix, batch 2, on). */
  entrypointSha256?: string;
  /** M12a part A: the copy of the script as the run started (records from M12a on; its sha256 is entrypointSha256). */
  entrypointCopy?: { path: string; sha256: string };
  /** The files the run created or changed (every executor record has it; optional for a reader of a record it did not check). */
  produced?: ProducedFile[];
  notes?: string[];
  reconciledAt?: string;
  /** M12a part A: the receipt the executor writes after the final record (absent in records written before M12a). */
  receipt?: string;
}

/**
 * M85: reproducibility facts from this run's saved record, not current settings or scientific interpretation.
 * The callback masks host paths while task-relative record/source paths remain discoverable.
 * Flags/wrapper are recorded components, not a claim to reconstruct the literal spawn argv.
 */
export function programReproductionLines(run: ProgramRunRecord, mask: (text: string) => string, maskArgument: (argument: string) => string = mask): string[] {
  const lines = [
    // Mask each original argument before JSON escaping doubles Windows backslashes.
    `- Recorded entrypoint and argument list: ${mask(run.entrypoint)}; ${JSON.stringify(run.args.map(maskArgument))}`,
    `- Recorded working directory: ${run.workingDirectory ?? "not recorded"}`,
    run.command
      ? `- Recorded launch components (not literal spawn argv): flags ${JSON.stringify(run.command.flags)}; wrapper ${run.command.wrapper}, sha256 ${run.command.wrapperSha256}; shell ${run.command.shell}`
      : "- Recorded launch components: not recorded",
    run.environment
      ? `- Recorded environment variable names only: inherited ${JSON.stringify(run.environment.inherited)}; set ${JSON.stringify(run.environment.set)}; blanked ${JSON.stringify(run.environment.blanked)}; local directories ${run.environment.localDirectories}`
      : "- Recorded environment variable names: not recorded",
    run.limits
      ? `- Recorded execution time settings (ms): applied ${run.limits.timeoutMs}; requested ${run.limits.requestedTimeoutMs ?? "not separately requested"}; configured ${run.limits.configuredTimeoutMs}; extensions ${run.extensions ? JSON.stringify(run.extensions) : "not recorded"}`
      : "- Recorded execution time settings: not recorded",
    "- Arbitrary environment values, interpreter version and package versions are not recorded here; this is not a scientific validation or a complete environment lockfile.",
  ];
  // The first line is already masked field by field; masking its JSON again
  // would reinterpret escaped quotes/backslashes as path syntax.
  return lines.map((line, index) => index === 0 ? line : mask(line));
}
