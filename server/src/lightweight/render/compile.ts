// TeX compile wrapper for reading versions (implementation plan M5 item 4). Own wrapper, not
// compileV4SourcePresentation (which runs no bibtex and imports the v4 presentation stack): XeLaTeX
// twice, or XeLaTeX, BibTeX and XeLaTeX twice when a bibliography is given. No shell, no shell
// escape, fixed file names in a short scratch directory under the system temporary directory (TeX
// tools have their own path limits on Windows). A time limit or an abort ends the compile's process
// tree (taskkill /T /F on Windows, the process group elsewhere) and waits a bounded time for the
// processes to let go of their output; a pass whose output stays held (a process that left the tree)
// ends anyway, so the single PDF queue never waits forever, and the failure says what was ended. A
// failure never touches the stage body or the TeX saved by the caller. Scratch directories left by a
// stopped process are removed at the next start once they are old enough (sweepCompileScratch).
// M13a B1 (implementation plan M13a item 2; decision D13): a manuscript is compiled from its own files. The input may name the
// main file (main, in a subdirectory or not; the passes run in its directory under its own job name) and give files at
// relative paths with subdirectories; BibTeX may run as before (when a database is given), or "auto": after the first
// XeLaTeX pass, when the .aux names a database (\bibdata). BibTeX exit 1 or 2 with a .bbl written is not a failure: the
// compile goes on with that .bbl and says so in its warnings; exit 3 or more, no exit code or no .bbl is. Undefined citations
// and references the final XeLaTeX pass reports are warnings too. Without these inputs a compile is exactly as before.
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Default time limit of one reading-version compile, all passes together (docs/lightweight/runtime-defaults.md). */
export const PDF_COMPILE_TIMEOUT_MS = 180_000;
/** Time limit of one manuscript compile, all passes together (M13a, decision D13: up to four passes; runtime-defaults.md). */
export const MANUSCRIPT_COMPILE_TIMEOUT_MS = 300_000;
/** After the processes were told to end: how long a pass waits for them to release their output before it ends anyway. */
export const COMPILE_KILL_WAIT_MS = 5_000;
/** Scratch directories older than this are left over from a stopped process (a compile lasts at most its time limit). */
export const COMPILE_SCRATCH_MAX_AGE_MS = 24 * 3_600_000;
const OUTPUT_LIMIT = 2_000_000;
export const SCRATCH_PREFIX = "lwtex-";

export interface CompileInput {
  /** The main file's text, written at main; "" when the main file is one of files (an author's file, compiled as its bytes are). */
  tex: string;
  /**
   * The main file's path in the compile directory (M13a): relative, with / between directories, ending in .tex; the passes
   * run in its directory and BibTeX takes its name without the extension. Default reading.tex.
   */
  main?: string;
  /** Files placed at their relative paths in the compile directory (M13a), directories made as needed; one may be main. */
  files?: readonly { path: string; bytes: Uint8Array }[];
  /** Files placed next to the main file (images); names are plain file names. */
  assets?: readonly { fileName: string; bytes: Uint8Array }[];
  /** A BibTeX database placed next to the main file: unless bibtex says otherwise, bibtex runs between the first and the second XeLaTeX pass. */
  bibliography?: { fileName: string; bytes: Uint8Array } | null;
  /**
   * BibTeX (M13a, decision D13): "auto" runs it when the .aux of the first XeLaTeX pass names a database (\bibdata), "never" does
   * not run it. Not given: it runs when a bibliography is given, as before.
   */
  bibtex?: "auto" | "never";
  signal: AbortSignal;
  timeoutMs?: number;
  /** Tests: the bounded wait after the processes were ended, and the parent of the scratch directory. */
  killWaitMs?: number;
  scratchRoot?: string;
  /** Tests: the pass runner (runCompilePass), so the passes can be played without TeX. */
  runPass?: typeof runCompilePass;
}

export interface CompileResult {
  /** The PDF bytes when every XeLaTeX pass ended with exit code 0 (and BibTeX as the warnings say) and a PDF with a %PDF- header was written. */
  pdf: Buffer | null;
  log: string;
  timedOut: boolean;
  aborted: boolean;
  /** Why no PDF was produced; null when pdf is set. */
  failure: string | null;
  /**
   * What the compile went on despite (M13a, decision D13): BibTeX ended with exit code 1 or 2 and its .bbl was used; the final
   * XeLaTeX pass reports undefined citations/references, box-layout or package
   * notices, or an executed manuscript width fallback to literal math. This is
   * a bounded diagnostic summary, not a warning-free or visual-quality certificate.
   * Present only when there are some.
   */
  warnings?: string[];
}

export type TexCompiler = (input: CompileInput) => Promise<CompileResult>;

const plainName = (name: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(name) && !name.includes("..");
/** Deepest directory nesting of a compile file (the file blocks of a delivery have at most 8, task paths a few more). */
const COMPILE_PATH_DEPTH = 16;

/**
 * A file path inside the compile directory (M13a): relative, / between directories, no empty, "." or ".." part, no part that
 * Windows cannot hold (reserved characters, control characters, a trailing dot or space, a device name). Throws otherwise:
 * the caller placed the files, so a path that is not one is a caller error, not a failed compile.
 */
function compilePath(value: string, what: string): string {
  const parts = typeof value === "string" ? value.split("/") : [];
  if (!parts.length || value.includes("\\") || path.win32.isAbsolute(value) || path.posix.isAbsolute(value) || parts.length > COMPILE_PATH_DEPTH
    || parts.some(part => !part || part === "." || part === ".." || part.length > 120 || /[<>:"|?*]/.test(part) || [...part].some(character => character.charCodeAt(0) < 32)
      || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))
    throw new Error(`Compile ${what} ${JSON.stringify(value)} is not a safe relative path.`);
  return value;
}

/** Whether a path can be placed in a compile directory by compilePath's rule (M13a B3: the layout of a manuscript's files decides by it). */
export function isCompilePath(value: string): boolean {
  try { compilePath(value, "file"); return true; } catch { return false; }
}

/** Placing the inputs (M13a): where each one goes, checked so that no two collide and none is an output the compile reads. */
interface Placement { main: string; mainBytes: Uint8Array | string; directory: string; job: string; entries: { path: string; bytes: Uint8Array }[] }
function placement(input: CompileInput): Placement {
  const main = compilePath(input.main ?? "reading.tex", "main file");
  if (!/\.tex$/i.test(main)) throw new Error(`Compile main file ${JSON.stringify(main)} does not end in .tex.`);
  const directory = path.posix.dirname(main);
  const job = path.posix.parse(main).name;
  const beside = (name: string) => directory === "." ? name : `${directory}/${name}`;
  const legacy = [...(input.assets ?? []), ...(input.bibliography ? [input.bibliography] : [])];
  for (const asset of legacy)
    if (!plainName(asset.fileName) || asset.fileName.toLowerCase().startsWith(`${job.toLowerCase()}.`)) throw new Error(`Compile asset ${JSON.stringify(asset.fileName)} is not a plain file name.`);
  const given = (input.files ?? []).map(file => ({ path: compilePath(file.path, "file"), bytes: file.bytes }));
  const mainEntry = given.find(file => file.path === main);
  if (mainEntry && input.tex !== "") throw new Error(`Compile main file ${JSON.stringify(main)} is given both as text and as one of the files.`);
  const outputs = new Set(["aux", "log", "pdf"].map(extension => beside(`${job}.${extension}`).toLowerCase()));
  const entries = [...given.filter(file => file !== mainEntry), ...legacy.map(asset => ({ path: beside(asset.fileName), bytes: asset.bytes }))];
  const seen = new Set<string>([main.toLowerCase()]);
  const directories = new Set<string>();
  for (const entry of [{ path: main }, ...entries]) {
    const parts = entry.path.toLowerCase().split("/");
    for (let depth = 1; depth < parts.length; depth++) directories.add(parts.slice(0, depth).join("/"));
  }
  for (const entry of entries) {
    const key = entry.path.toLowerCase();
    if (seen.has(key) || directories.has(key) || outputs.has(key)) throw new Error(`Compile file ${JSON.stringify(entry.path)} collides with another input or with an output of the compile.`);
    seen.add(key);
  }
  if (directories.has(main.toLowerCase())) throw new Error(`Compile main file ${JSON.stringify(main)} collides with a directory of the files.`);
  return { main, mainBytes: mainEntry ? mainEntry.bytes : input.tex, directory, job, entries };
}

/** The final XeLaTeX pass's output with the lines TeX broke at its line length (79 characters) joined again. */
function unwrapTexOutput(output: string): string {
  return output.split(/\r?\n/).reduce<string[]>((lines, line) => {
    if (lines.length && lines.at(-1)!.length === 79) lines[lines.length - 1] += line; else lines.push(line);
    return lines;
  }, []).join("\n");
}

/** How many keys of each kind a warning names before "and N more". */
const WARNING_KEYS = 40;

/**
 * Undefined citations and references the final XeLaTeX pass reported (M13a, decision D13: a compile goes on with them, and says
 * so): LaTeX's and natbib's "Citation `key' on page N undefined" and "Reference `label' on page N undefined", one warning per
 * kind with the keys in the order first reported, or LaTeX's closing "There were undefined references/citations" alone.
 */
export function undefinedReferenceWarnings(finalPassOutput: string): string[] {
  const text = unwrapTexOutput(finalPassOutput);
  const warnings: string[] = [];
  for (const kind of ["Citation", "Reference"] as const) {
    const keys = new Map<string, string[]>();
    for (const match of text.matchAll(new RegExp(`Warning: ${kind} [\`']([^'\`\\n]+)' on page (\\S+) undefined`, "g"))) {
      const pages = keys.get(match[1]) ?? [];
      if (!pages.includes(match[2])) pages.push(match[2]);
      keys.set(match[1], pages);
    }
    const listed = [...keys].slice(0, WARNING_KEYS).map(([key, pages]) => `${key} (page ${pages.join(", ")})`);
    if (keys.size) warnings.push(`The final XeLaTeX pass reports ${keys.size} undefined ${kind === "Citation" ? "citation" : "reference"}${keys.size === 1 ? "" : "s"}: ${listed.join("; ")}${keys.size > WARNING_KEYS ? `; and ${keys.size - WARNING_KEYS} more` : ""}.`);
  }
  if (!warnings.length && /There were undefined (?:references|citations)/.test(text))
    warnings.push("The final XeLaTeX pass reports undefined references or citations; no key could be read from its output.");
  return warnings;
}

/** Fixed markers emitted only from a current manuscript renderer's executed
 * width-fallback branches. A successful compiler does not certify layout. */
export function manuscriptMathFallbackWarnings(finalPassOutput: string): string[] {
  const text = unwrapTexOutput(finalPassOutput);
  const kinds = [...text.matchAll(/^\s*AP-MANUSCRIPT-MATH-FALLBACK-V1:(display-width|cell-width)\s*$/gm)].map(match => match[1]);
  return kinds.length ? [`The final XeLaTeX pass reports manuscript math displayed as complete literal source after width measurement (${kinds.filter(kind => kind === "display-width").length} display fallback(s), ${kinds.filter(kind => kind === "cell-width").length} cell or inline-context fallback(s)). Successful TeX exit codes alone do not establish formula typesetting fidelity for those spans.`] : [];
}

/** Mechanical notices from the final pass only. The terminal and .log can
 * contain the same message, so list distinct notices rather than double-counting
 * occurrences. Keep the raw output for locations and complete details. Neither
 * an empty summary nor a successful compile certifies publication layout. */
export function texDiagnosticWarnings(finalPassOutput: string): string[] {
  const text = unwrapTexOutput(finalPassOutput);
  const warnings: string[] = [];
  const boxes = [...new Set([...text.matchAll(/^((?:Overfull|Underfull) \\[hv]box[^\r\n]*)/gm)].map(match => match[1].trim()))];
  const boxExcerpts = boxes.slice(0, 8).map(notice => `${notice.slice(0, 1000)}${notice.length > 1000 ? " [summary shortened; see compile log]" : ""}`);
  if (boxes.length) warnings.push(`The final XeLaTeX pass reports ${boxes.length} distinct box-layout notice(s): ${boxExcerpts.join("; ")}${boxes.length > 8 ? `; and ${boxes.length - 8} more` : ""}. The PDF remains available; inspect the compile log and rendered pages before claiming layout quality.`);
  const notices = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (let at = 0; at < lines.length; at++) {
    if (!/^(?:LaTeX(?: Font)?|Package [\w.-]+|Class [\w.-]+) Warning:/.test(lines[at])) continue;
    let notice = lines[at].trim();
    // These have a dedicated, key-preserving summary above. Do not add a
    // second warning for the same undefined-reference/citation observation.
    if (/Warning: (?:Citation|Reference) [`']|Warning: There were undefined (?:references|citations)/.test(notice)) continue;
    while (at + 1 < lines.length && /^\([\w.-]+\)\s+\S/.test(lines[at + 1])) notice += ` ${lines[++at].replace(/^\([\w.-]+\)\s+/, "").trim()}`;
    notices.add(notice);
  }
  for (const notice of [...notices].slice(0, WARNING_KEYS)) warnings.push(`The final XeLaTeX pass reports: ${notice.slice(0, 1000)}${notice.length > 1000 ? " [summary shortened; see compile log]" : ""}`);
  if (notices.size > WARNING_KEYS) warnings.push(`The final XeLaTeX pass reports ${notices.size - WARNING_KEYS} more distinct compiler warning(s); see the compile log.`);
  return warnings;
}

/** BibTeX's own count of its errors and warnings ("(There were 13 error messages)"), as it wrote it, or null. */
function bibtexCounts(output: string): string | null {
  const counts = [...output.matchAll(/\(There (?:was|were) (\d+) (error messages?|warnings?)\)/g)].map(match => `${match[1]} ${match[2]}`);
  return counts.length ? counts.join(", ") : null;
}

/** Logs are compiler outputs in this invocation's owned scratch tree, never
 * authored inputs. Do not follow a link or read a replaced/outside file just
 * to collect optional diagnostics. Directory mappings are resolved before the
 * containment check; the opened file must still be the lstat'ed plain file. */
async function compileLogLocation(file: string, workDirectory: string, scratch: string): Promise<void> {
  const [root, work, parent] = await Promise.all([fs.realpath(scratch), fs.realpath(workDirectory), fs.realpath(path.dirname(file))]);
  const relative = path.relative(root, work);
  if (parent !== work || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) throw new Error("outside the compile scratch directory");
}

async function freshCompileLog(file: string, workDirectory: string, scratch: string): Promise<string | null> {
  try {
    await compileLogLocation(file, workDirectory, scratch);
    const info = await fs.lstat(file);
    if (!info.isFile() || info.isSymbolicLink()) return "the previous transcript is not a plain file and was not read or followed";
    await fs.unlink(file); // Only the checked scratch entry, never a link target.
    return null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "the previous transcript could not be safely cleared";
  }
}

async function readCompileLog(file: string, workDirectory: string, scratch: string): Promise<{ text: string; problem: string | null; truncated: boolean }> {
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
  try {
    await compileLogLocation(file, workDirectory, scratch);
    const expected = await fs.lstat(file, { bigint: true });
    if (!expected.isFile() || expected.isSymbolicLink()) throw new Error("not a plain file");
    const realFile = await fs.realpath(file), realWork = await fs.realpath(workDirectory);
    if (path.dirname(realFile) !== realWork) throw new Error("outside the compile directory");
    handle = await fs.open(file, "r");
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile() || opened.dev !== expected.dev || opened.ino !== expected.ino || opened.birthtimeNs !== expected.birthtimeNs) throw new Error("file identity changed");
    // Bound allocation and I/O before decoding, not after readFile has already
    // allocated the entire transcript. One extra byte establishes truncation;
    // a stream decode omits an incomplete UTF-8 character at the excerpt edge.
    const bytes = Buffer.allocUnsafe(OUTPUT_LIMIT + 1);
    let used = 0;
    while (used < bytes.length) {
      const read = await handle.read(bytes, used, bytes.length - used, used);
      if (!read.bytesRead) break;
      used += read.bytesRead;
    }
    const truncated = used > OUTPUT_LIMIT;
    const decoder = new TextDecoder("utf-8");
    return { text: decoder.decode(bytes.subarray(0, Math.min(used, OUTPUT_LIMIT)), { stream: truncated }), problem: null, truncated };
  } catch (error) {
    return { text: "", problem: (error as NodeJS.ErrnoException).code === "ENOENT" ? "this pass wrote no transcript" : "the transcript could not be safely read as the same plain scratch file", truncated: false };
  } finally { await handle?.close().catch(() => undefined); }
}

/**
 * Ends a process and its children: taskkill /T /F on Windows (waited for, bounded), the process group
 * elsewhere (the child leads its own group). Returns a note when ending them failed.
 */
function killTree(pid: number | undefined, waitMs: number): Promise<string | null> {
  if (!pid) return Promise.resolve(null);
  if (process.platform === "win32") {
    return new Promise(resolve => {
      let done = false;
      const settle = (note: string | null) => { if (!done) { done = true; clearTimeout(timer); resolve(note); } };
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      const timer = setTimeout(() => settle(`taskkill for process ${pid} did not finish within ${waitMs} ms.`), waitMs);
      killer.once("error", error => settle(`taskkill for process ${pid} could not run: ${error.message}`));
      // Exit code 128: the process had already ended.
      killer.once("close", code => settle(code === 0 || code === 128 ? null : `taskkill for process ${pid} ended with exit code ${code}.`));
    });
  }
  try { process.kill(-pid, "SIGKILL"); return Promise.resolve(null); }
  catch (groupError) {
    try { process.kill(pid, "SIGKILL"); return Promise.resolve(null); }
    catch (error) { return Promise.resolve((error as NodeJS.ErrnoException).code === "ESRCH" ? null : `The compile processes could not be ended: ${(groupError as Error).message}`); }
  }
}

export interface PassOutcome { code: number | null; output: string; lingering: boolean }

/**
 * One pass of the compile (exported for tests): the command runs without a shell in the scratch
 * directory; an abort ends its process tree, and the pass ends once every process let go of its
 * output, or after killWaitMs (lingering: true) when one that left the tree still holds it.
 */
export function runCompilePass(command: string, args: string[], cwd: string, signal: AbortSignal, killWaitMs: number): Promise<PassOutcome> {
  return new Promise(resolve => {
    let output = "";
    let settled = false;
    let waitTimer: NodeJS.Timeout | null = null;
    const append = (bytes: Buffer) => { if (output.length < OUTPUT_LIMIT) output += bytes.toString("utf8").slice(0, OUTPUT_LIMIT - output.length); };
    // Elsewhere than Windows the child leads its own process group, so the whole group can be ended.
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], shell: false, detached: process.platform !== "win32" });
    const finish = (code: number | null, lingering = false) => {
      if (settled) return;
      settled = true;
      if (waitTimer) clearTimeout(waitTimer);
      signal.removeEventListener("abort", abort);
      resolve({ code, output, lingering });
    };
    function abort(): void {
      void killTree(child.pid, killWaitMs).then(note => { if (note) append(Buffer.from(`\n[${note}]\n`)); });
      // The pass ends when every process holding its output let go; one that left the tree (or was not
      // ended) could hold it forever, so the pass ends after a bounded wait and stops reading.
      waitTimer = setTimeout(() => {
        if (settled) return;
        append(Buffer.from(`\n[The compile's processes did not release their output within ${killWaitMs} ms of being ended; the output is no longer read.]\n`));
        child.stdout.destroy();
        child.stderr.destroy();
        finish(null, true);
      }, killWaitMs);
      waitTimer.unref();
    }
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.once("error", error => { append(Buffer.from(`${error.message}\n`)); finish(null); });
    child.once("close", code => finish(code));
  });
}

/**
 * XeLaTeX twice, or XeLaTeX, BibTeX and XeLaTeX twice (when a bibliography is given, or with bibtex "auto" when the first pass's
 * .aux names a database), in a scratch directory that is removed afterwards.
 */
export const compileWithXelatex: TexCompiler = async input => {
  const placed = placement(input);
  const runPass = input.runPass ?? runCompilePass;
  const timeoutMs = input.timeoutMs ?? PDF_COMPILE_TIMEOUT_MS;
  const killWaitMs = input.killWaitMs ?? COMPILE_KILL_WAIT_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([input.signal, timeout]);
  const scratchRoot = path.resolve(input.scratchRoot ?? os.tmpdir());
  const directory = await fs.mkdtemp(path.join(scratchRoot, SCRATCH_PREFIX));
  // The passes run in the main file's directory, under its job name.
  const workDirectory = placed.directory === "." ? directory : path.join(directory, ...placed.directory.split("/"));
  const inWork = (extension: string) => path.join(workDirectory, `${placed.job}.${extension}`);
  let log = "";
  const warnings: string[] = [];
  const result = (pdf: Buffer | null, failure: string | null): CompileResult =>
    ({ pdf, log, timedOut: timeout.aborted && !input.signal.aborted, aborted: input.signal.aborted, failure, ...(warnings.length ? { warnings: [...warnings] } : {}) });
  try {
    for (const entry of [{ path: placed.main, bytes: placed.mainBytes }, ...placed.entries]) {
      const target = path.join(directory, ...entry.path.split("/"));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, entry.bytes);
    }
    const xelatex = ["-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error", path.posix.basename(placed.main)];
    // Not given: BibTeX runs when a database is given (as before M13a); "auto" decides after the first pass.
    const bibtex = input.bibtex ?? (input.bibliography ? "always" : "never");
    const passes: Array<{ command: string; args: string[]; label: string }> = [{ command: "xelatex", args: xelatex, label: "XeLaTeX pass 1" }];
    let finalOutput = "";
    let finalTranscriptProblem: string | null = null;
    for (let index = 0; index < passes.length; index++) {
      const pass = passes[index];
      if (signal.aborted) return result(null, timeout.aborted && !input.signal.aborted ? `The compile reached its time limit of ${timeoutMs} ms before ${pass.label}.` : `The compile was stopped before ${pass.label}.`);
      // A prior successful pass's .log is not evidence about this pass. Failure
      // to prepare optional diagnostics is recorded, not a new PDF gate.
      if (pass.command === "xelatex") finalTranscriptProblem = await freshCompileLog(inWork("log"), workDirectory, directory);
      const outcome = await runPass(pass.command, pass.args, workDirectory, signal, killWaitMs);
      log += `\n--- ${pass.label} (${pass.command}${pass.command === "xelatex" ? ", no shell escape" : ""}) exit ${outcome.code} ---\n${outcome.output}`;
      if (signal.aborted) {
        const ended = outcome.lingering ? `its processes were told to end, but some still held their output after ${killWaitMs} ms and may still be running` : "its processes were ended";
        return result(null, timeout.aborted && !input.signal.aborted ? `The compile reached its time limit of ${timeoutMs} ms during ${pass.label}; ${ended}.` : `The compile was stopped during ${pass.label}; ${ended}.`);
      }
      if (pass.command === "bibtex") {
        // Decision D13: BibTeX exit 1 (warnings) or 2 (errors) with a .bbl written goes on with that .bbl, and says so; exit 3 or
        // more (a fatal error), no exit code, or no .bbl is a failed compile.
        const bbl = await fs.stat(inWork("bbl")).then(info => info.isFile(), () => false);
        if (outcome.code === 0 && bbl) continue;
        if ((outcome.code === 1 || outcome.code === 2) && bbl) {
          const counts = bibtexCounts(outcome.output);
          warnings.push(`BibTeX ended with exit code ${outcome.code}${counts ? ` (${counts})` : ""}; the compile went on with the ${placed.job}.bbl it wrote. Its messages are in the compile log.`);
          continue;
        }
        try { log += `\n--- ${placed.job}.blg ---\n${(await fs.readFile(inWork("blg"), "utf8")).slice(0, OUTPUT_LIMIT)}`; } catch { /* no BibTeX log written */ }
        return result(null, `BibTeX ended with exit code ${outcome.code}${bbl ? "" : ` and wrote no ${placed.job}.bbl`}.`);
      }
      if (outcome.code !== 0) {
        const transcript = finalTranscriptProblem ? { text: "", problem: finalTranscriptProblem, truncated: false } : await readCompileLog(inWork("log"), workDirectory, directory);
        if (transcript.text) log += `\n--- ${placed.job}.log ---\n${transcript.text}`;
        else log += `\n[${pass.label} transcript unavailable: ${transcript.problem}; terminal output is retained.]\n`;
        if (transcript.truncated) {
          const note = `Only the first ${OUTPUT_LIMIT} bytes of the ${pass.label} transcript were read and retained; later compiler diagnostics were not checked and are unknown.`;
          log += `\n[${note}]\n`; warnings.push(note);
        }
        return result(null, `${pass.label} ended with exit code ${outcome.code}.`);
      }
      finalOutput = outcome.output;
      if (index === 0) {
        const aux = bibtex === "auto" ? await fs.readFile(inWork("aux"), "utf8").catch(() => "") : "";
        passes.push(...(bibtex === "always" || /\\bibdata\{/.test(aux)
          ? [{ command: "bibtex", args: [placed.job], label: "BibTeX" }, { command: "xelatex", args: xelatex, label: "XeLaTeX pass 2" }, { command: "xelatex", args: xelatex, label: "XeLaTeX pass 3" }]
          : [{ command: "xelatex", args: xelatex, label: "XeLaTeX pass 2" }]));
      }
    }
    // Successful TeX runs can report details only in the transcript file. Keep
    // that final log before scratch cleanup, just as failed compiles do. Older
    // runners without a .log still retain their actual terminal output.
    const transcript = finalTranscriptProblem ? { text: "", problem: finalTranscriptProblem, truncated: false } : await readCompileLog(inWork("log"), workDirectory, directory);
    if (transcript.problem) {
      const note = `The final XeLaTeX transcript is unavailable: ${transcript.problem}. Terminal output is retained; log-only diagnostics are unknown, not certified absent.`;
      log += `\n[${note}]\n`; warnings.push(note);
    } else log += `\n--- final ${placed.job}.log ---\n${transcript.text}`;
    if (transcript.truncated) {
      const note = `Only the first ${OUTPUT_LIMIT} bytes of the final XeLaTeX transcript were read and retained; later compiler diagnostics were not checked and are unknown.`;
      log += `\n[${note}]\n`; warnings.push(note);
    }
    const diagnostics = `${finalOutput}\n${transcript.text}`;
    warnings.push(...undefinedReferenceWarnings(diagnostics), ...manuscriptMathFallbackWarnings(finalOutput), ...texDiagnosticWarnings(diagnostics));
    let pdf: Buffer;
    try { pdf = await fs.readFile(inWork("pdf")); }
    catch (error) { return result(null, `No PDF was written: ${error instanceof Error ? error.message : String(error)}`); }
    if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-") return result(null, "The file written is not a PDF.");
    return result(pdf, null);
  } finally {
    if (path.dirname(directory) === scratchRoot && path.basename(directory).startsWith(SCRATCH_PREFIX))
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
  }
};

/**
 * Removes compile scratch directories (lwtex-*) directly under `directory` that are older than
 * maxAgeMs: they were left by a process that stopped during a compile (its cleanup never ran). Younger
 * ones may belong to a compile running now, in this or another process, and are kept. Best effort;
 * returns the names removed.
 */
export async function sweepCompileScratch(directory: string = os.tmpdir(), maxAgeMs: number = COMPILE_SCRATCH_MAX_AGE_MS, now: number = Date.now()): Promise<string[]> {
  const parent = path.resolve(directory);
  let names: string[];
  try { names = await fs.readdir(parent); } catch { return []; }
  const removed: string[] = [];
  for (const name of names) {
    if (!name.startsWith(SCRATCH_PREFIX)) continue;
    const target = path.join(parent, name);
    try {
      const info = await fs.lstat(target);
      if (!info.isDirectory() || info.isSymbolicLink() || now - info.mtimeMs < maxAgeMs) continue;
      await fs.rm(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
      removed.push(name);
    } catch { /* in use or already gone: left as it is */ }
  }
  return removed;
}
