// M5 compile wrapper (render/compile.ts) with real processes, no TeX: a pass whose output is still held
// by a process that left the compile's process tree (so ending the tree cannot end it) ends within a
// bounded wait after the abort and says so, so the single PDF queue never waits forever; compile
// scratch directories left by a stopped process are removed at the next start once they are old
// enough. Real XeLaTeX runs are in v2/render.xelatex.v2.ts.
// M13a B1 (decision D13), with the passes played by an injected runner (no TeX): a main file in a subdirectory and files with
// subdirectories are placed and the passes run in the main file's directory under its job name; BibTeX "auto" runs only when the
// first pass's .aux names a database; BibTeX exit 1 or 2 with a .bbl goes on with a warning, exit 3, no exit code or no .bbl
// fails; the final pass's undefined citations and references are warnings; inputs that cannot be placed are refused before
// anything runs; without the new inputs a compile runs exactly the passes it ran before.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { compileWithXelatex, COMPILE_SCRATCH_MAX_AGE_MS, MANUSCRIPT_COMPILE_TIMEOUT_MS, PDF_COMPILE_TIMEOUT_MS, runCompilePass, SCRATCH_PREFIX, sweepCompileScratch,
  undefinedReferenceWarnings, type CompileInput, type PassOutcome } from "../../src/lightweight/render/compile.js";
import { LW as LW_ROUTES, startHarness } from "./helpers/lightweightHttp.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// top.cjs starts middle.cjs with the same output; middle starts the grandchild (which holds that output
// for HOLD_MS and writes its pid) and exits at once, so the grandchild is outside top's process tree:
// on Windows its parent is gone (and, detached, it is outside the job object Node gives its children);
// elsewhere it has a session of its own. top then waits to be ended.
const HOLD_MS = 12_000;
const TOP = `const { spawn } = require("node:child_process");
const middle = spawn(process.execPath, [require("node:path").join(__dirname, "middle.cjs")], { stdio: "inherit", windowsHide: true });
middle.on("exit", () => { require("node:fs").writeFileSync(require("node:path").join(process.cwd(), "ready"), "ready"); });
setInterval(() => {}, 1000);
`;
const MIDDLE = `const { spawn } = require("node:child_process");
const code = "require('node:fs').writeFileSync(require('node:path').join(process.cwd(), 'grandchild.pid'), String(process.pid)); process.stdout.write('grandchild holds the output. '); setTimeout(() => {}, ${HOLD_MS});";
const grandchild = spawn(process.execPath, ["-e", code], { stdio: "inherit", detached: true, windowsHide: true });
grandchild.on("spawn", () => setTimeout(() => process.exit(0), 300));
`;

async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  for (const start = Date.now(); !(await condition());) {
    if (Date.now() - start > timeoutMs) return false;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  return true;
}


/**
 * Fixture teardown only: the same directory must support rename and rename-back before the original
 * cleanup deadline. This is an observed directory-operation barrier, not proof that every OS handle
 * has closed, a process-identity certificate, or a diagnosis of an earlier EBUSY.
 */
interface DirectoryBarrierStat {
  dev: bigint; ino: bigint; birthtimeNs: bigint;
  isDirectory(): boolean; isSymbolicLink(): boolean;
}
interface DirectoryBarrierIo {
  lstat(file: string): Promise<DirectoryBarrierStat>;
  rename(from: string, to: string): Promise<void>;
}
interface DirectoryBarrierClock { now(): number; delay(ms: number): Promise<void> }
const barrierClock: DirectoryBarrierClock = {
  now: () => performance.now(),
  delay: ms => new Promise(resolve => setTimeout(resolve, ms)),
};
const barrierIo: DirectoryBarrierIo = {
  lstat: file => fs.lstat(file, { bigint: true }),
  rename: (from, to) => fs.rename(from, to),
};
const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string" ? error.code : undefined;
const sameDirectory = (left: DirectoryBarrierStat, right: DirectoryBarrierStat): boolean =>
  left.isDirectory() && !left.isSymbolicLink() && right.isDirectory() && !right.isSymbolicLink()
  && left.dev === right.dev && left.ino === right.ino && left.birthtimeNs === right.birthtimeNs;

async function directoryRenameBarrier(directory: string, deadlineAt: number,
  io: DirectoryBarrierIo = barrierIo, clock: DirectoryBarrierClock = barrierClock): Promise<void> {
  const parent = path.dirname(directory);
  const probe = path.join(parent, "." + path.basename(directory) + ".release-" + randomUUID());
  let location = directory;
  const context = () => "original=" + directory + "; possible retained probe=" + probe + "; last confirmed location=" + location;
  const checkTime = (phase: string) => {
    if (clock.now() >= deadlineAt)
      throw new Error("Fixture directory-operation deadline expired during " + phase + "; " + context());
  };
  const read = async (file: string, phase: string) => {
    checkTime(phase);
    const value = await io.lstat(file);
    checkTime(phase);
    return value;
  };
  const absent = async (file: string, phase: string) => {
    checkTime(phase);
    try { await io.lstat(file); }
    catch (error) {
      checkTime(phase);
      if (errorCode(error) === "ENOENT") return;
      throw error;
    }
    throw new Error("Fixture directory-operation destination already exists: " + file);
  };
  const original = await read(directory, "initial directory identity");
  const originalParent = await read(parent, "initial parent identity");
  if (!sameDirectory(original, original) || !sameDirectory(originalParent, originalParent))
    throw new Error("Fixture directory-operation requires plain directories: " + directory);
  await absent(probe, "initial probe absence");
  const rename = async (from: string, to: string, phase: string) => {
    for (;;) {
      checkTime(phase);
      if (!sameDirectory(originalParent, await read(parent, phase + " parent identity")))
        throw new Error("Fixture directory-operation parent identity changed: " + parent);
      if (!sameDirectory(original, await read(from, phase + " directory identity")))
        throw new Error("Fixture directory-operation directory identity changed: " + from);
      await absent(to, phase + " destination absence");
      checkTime(phase);
      try {
        await io.rename(from, to);
        location = to; // Retain the published location even if a post-operation check fails.
      } catch (error) {
        checkTime(phase);
        // These Windows results can be transient sharing/permission failures; they are not proof
        // of a particular holder. Other errors are never retried. No rm or cwd relocation occurs.
        if (errorCode(error) !== "EBUSY" && errorCode(error) !== "EPERM") throw error;
        await clock.delay(Math.min(20, deadlineAt - clock.now()));
        continue;
      }
      checkTime(phase);
      if (!sameDirectory(originalParent, await read(parent, phase + " parent readback")))
        throw new Error("Fixture directory-operation parent identity changed: " + parent);
      if (!sameDirectory(original, await read(to, phase + " directory readback")))
        throw new Error("Fixture directory-operation directory identity changed: " + to);
      await absent(from, phase + " old-name absence");
      return;
    }
  };
  try {
    await rename(directory, probe, "rename to owned probe");
    await rename(probe, directory, "rename back to original");
    if (!sameDirectory(original, await read(directory, "final restored identity")))
      throw new Error("Fixture directory-operation restored identity changed: " + directory);
    await absent(probe, "final probe absence");
  } catch (error) {
    // Never force-remove the now-missing original path or erase the probe as apparent success.
    // Failed / expired restore retains its exact path for the outer fixture's failure evidence.
    throw new Error("Fixture directory-operation barrier failed; " + context(), { cause: error });
  }
}

async function withinFixtureDeadline<T>(operation: () => Promise<T>, deadlineAt: number, phase: string): Promise<T> {
  const remaining = deadlineAt - performance.now();
  if (remaining <= 0) throw new Error("Fixture cleanup deadline expired before " + phase);
  let timer: NodeJS.Timeout | undefined;
  try {
    const value = await Promise.race([operation(), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Fixture cleanup deadline expired during " + phase)), Math.max(0, deadlineAt - performance.now()));
    })]);
    if (performance.now() >= deadlineAt) throw new Error("Fixture cleanup deadline expired during " + phase);
    return value;
  } finally { clearTimeout(timer); }
}

async function waitForWithinFixtureDeadline(condition: () => boolean, deadlineAt: number,
  clock: DirectoryBarrierClock = barrierClock): Promise<boolean> {
  for (;;) {
    if (clock.now() >= deadlineAt) return false;
    const ready = condition();
    if (clock.now() >= deadlineAt) return false;
    if (ready) return true;
    await clock.delay(Math.min(20, deadlineAt - clock.now()));
  }
}

interface FixtureProcessIo { alive(pid: number): boolean; kill(pid: number): void }
const fixtureProcessIo: FixtureProcessIo = {
  alive: pid => {
    try { process.kill(pid, 0); return true; }
    catch (error) {
      if (errorCode(error) === "ESRCH") return false;
      throw new Error("Fixture grandchild status is unknown, not confirmed ended: " + pid, { cause: error });
    }
  },
  kill: pid => {
    try { process.kill(pid); }
    catch (error) {
      if (errorCode(error) !== "ESRCH") throw error;
    }
  },
};

async function endFixtureGrandchild(rawPid: string, deadlineAt: number,
  processIo: FixtureProcessIo = fixtureProcessIo, clock: DirectoryBarrierClock = barrierClock): Promise<void> {
  if (!/^[1-9][0-9]*$/.test(rawPid))
    throw new Error("Fixture grandchild PID missing or invalid; cleanup identity is unknown");
  const pid = Number(rawPid);
  if (!Number.isSafeInteger(pid) || pid > 0x7fffffff)
    throw new Error("Fixture grandchild PID is outside the supported positive integer range; cleanup identity is unknown");
  if (clock.now() >= deadlineAt) throw new Error("Fixture cleanup deadline expired before grandchild teardown");
  if (processIo.alive(pid)) processIo.kill(pid);
  if (!await waitForWithinFixtureDeadline(() => !processIo.alive(pid), deadlineAt, clock))
    throw new Error("Fixture grandchild did not end within the original shared cleanup window: " + pid);
}

async function cleanupEscapedCompileFixture(pass: Promise<PassOutcome>, controller: AbortController,
  directory: string, pidFile: string): Promise<void> {
  // One original 10s teardown window. The compile result itself is not a cleanup certificate.
  const cleanupDeadlineAt = performance.now() + 10_000;
  controller.abort(new Error("test ended"));
  await withinFixtureDeadline(() => pass, cleanupDeadlineAt, "compile-result join");
  const rawPid = await withinFixtureDeadline(async () => {
    try { return await fs.readFile(pidFile, "utf8"); }
    catch (error) { throw new Error("Fixture grandchild PID missing or unreadable; cleanup identity is unknown: " + pidFile, { cause: error }); }
  }, cleanupDeadlineAt, "fixture pid read");
  await endFixtureGrandchild(rawPid, cleanupDeadlineAt);
  await directoryRenameBarrier(directory, cleanupDeadlineAt);
}

test("a compile pass whose output is held by a process that left the tree ends within a bounded wait after the abort (the PDF queue never waits forever) and says the processes were told to end", async t => {
  const directory = await tempDirectory(t);
  await fs.writeFile(path.join(directory, "top.cjs"), TOP);
  await fs.writeFile(path.join(directory, "middle.cjs"), MIDDLE);
  const pidFile = path.join(directory, "grandchild.pid");
  const controller = new AbortController();
  const killWaitMs = 800;
  let settledAt = 0;
  const pass = runCompilePass(process.execPath, [path.join(directory, "top.cjs")], directory, controller.signal, killWaitMs).then(outcome => { settledAt = Date.now(); return outcome; });
  try {
    assert.ok(await waitFor(() => fs.stat(path.join(directory, "ready")).then(() => true, () => false), 15_000), "the process tree started");
    const grandchild = Number(await fs.readFile(pidFile, "utf8"));
    assert.ok(alive(grandchild), "the grandchild runs and holds the output");
    const abortedAt = Date.now();
    controller.abort(new Error("time limit"));
    const outcome = await pass;
    const waited = settledAt - abortedAt;
    assert.ok(waited < killWaitMs + 4_000, `the pass ended ${waited} ms after the abort, not when the grandchild let go (${HOLD_MS} ms)`);
    assert.ok(alive(grandchild), "it ended while the output was still held");
    assert.equal(outcome.lingering, true);
    assert.equal(outcome.code, null);
    assert.match(outcome.output, /grandchild holds the output/);
    assert.match(outcome.output, new RegExp(`did not release their output within ${killWaitMs} ms of being ended; the output is no longer read`));
  } finally {
    await cleanupEscapedCompileFixture(pass, controller, directory, pidFile);
  }
});

test("a compile pass that is aborted ends its process tree and ends as soon as the output is released (no lingering)", async t => {
  const directory = await tempDirectory(t);
  const controller = new AbortController();
  const pass = runCompilePass(process.execPath, ["-e", "process.stdout.write('started\\n'); setInterval(() => {}, 1000);"], directory, controller.signal, 5_000);
  await new Promise(resolve => setTimeout(resolve, 300));
  const abortedAt = Date.now();
  controller.abort(new Error("stop"));
  const outcome = await pass;
  assert.ok(Date.now() - abortedAt < 4_000, "ending the process released the output well before the bounded wait");
  assert.equal(outcome.lingering, false);
});

test("compile scratch directories left by a stopped process are removed at the next start once old enough; younger ones, files and other names are kept", async t => {
  const directory = await tempDirectory(t);
  const now = Date.now();
  const old = new Date(now - COMPILE_SCRATCH_MAX_AGE_MS - 60_000);
  for (const name of [`${SCRATCH_PREFIX}old`, `${SCRATCH_PREFIX}young`, "other-old"]) {
    await fs.mkdir(path.join(directory, name, "nested"), { recursive: true });
    await fs.writeFile(path.join(directory, name, "nested", "reading.log"), "log");
  }
  await fs.writeFile(path.join(directory, `${SCRATCH_PREFIX}file`), "a file, not a scratch directory");
  for (const name of [`${SCRATCH_PREFIX}old`, "other-old", `${SCRATCH_PREFIX}file`]) await fs.utimes(path.join(directory, name), old, old);
  assert.deepEqual(await sweepCompileScratch(directory, COMPILE_SCRATCH_MAX_AGE_MS, now), [`${SCRATCH_PREFIX}old`]);
  assert.deepEqual((await fs.readdir(directory)).sort(), [`${SCRATCH_PREFIX}file`, `${SCRATCH_PREFIX}young`, "other-old"]);
  // The service sweeps at start when it is given a scratch directory (index.ts: the system temporary directory, 24 h).
  await fs.mkdir(path.join(directory, `${SCRATCH_PREFIX}left`));
  await fs.utimes(path.join(directory, `${SCRATCH_PREFIX}left`), old, old);
  const h = await startHarness(t, { compileScratchSweep: { directory, maxAgeMs: COMPILE_SCRATCH_MAX_AGE_MS } });
  assert.equal(await fs.stat(path.join(directory, `${SCRATCH_PREFIX}left`)).then(() => true, () => false), false, "removed by the startup scan");
  assert.equal(await fs.stat(path.join(directory, `${SCRATCH_PREFIX}young`)).then(() => true, () => false), true);
  assert.equal(h.fetch.count, 0);
});

/** One pass as the injected runner saw it: command, arguments, directory (relative to the scratch directory) and the input files then. */
interface PlayedPass { command: string; args: string[]; cwd: string; files: Record<string, string> }
const scratchOf = (cwd: string): string => path.basename(cwd).startsWith(SCRATCH_PREFIX) ? cwd : scratchOf(path.dirname(cwd));
async function filesUnder(root: string, relative = ""): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await fs.readdir(path.join(root, relative), { withFileTypes: true })) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(found, await filesUnder(root, child));
    else found[child] = (await fs.readFile(path.join(root, child))).toString("base64");
  }
  return found;
}
/**
 * Plays the passes of a compile without TeX (M13a B1): records each pass with the files then in the scratch directory, and writes
 * what XeLaTeX and BibTeX would: the job's .aux (with the given text), log and PDF, and the .bbl and .blg when BibTeX "writes" them.
 */
function player(options: { aux?: string; bibtex?: { code: number | null; bbl: boolean; output?: string }; xelatexOutputs?: string[]; xelatexCode?: number } = {}) {
  const passes: PlayedPass[] = [];
  const outputs = new Set<string>();
  const runPass = async (command: string, args: string[], cwd: string): Promise<PassOutcome> => {
    const scratch = scratchOf(cwd);
    const files = Object.fromEntries(Object.entries(await filesUnder(scratch)).filter(([file]) => !outputs.has(file)));
    passes.push({ command, args, cwd: path.relative(scratch, cwd).split(path.sep).join("/"), files });
    const write = async (name: string, bytes: string) => {
      await fs.writeFile(path.join(cwd, name), bytes);
      outputs.add(path.relative(scratch, path.join(cwd, name)).split(path.sep).join("/"));
    };
    if (command === "bibtex") {
      const bibtex = options.bibtex ?? { code: 0, bbl: true };
      if (bibtex.bbl) await write(`${args[0]}.bbl`, "\\begin{thebibliography}{1}\\end{thebibliography}\n");
      await write(`${args[0]}.blg`, "This is the BibTeX log of the played pass.\n");
      return { code: bibtex.code, output: bibtex.output ?? "", lingering: false };
    }
    const job = path.posix.parse(args.at(-1)!).name;
    const number = passes.filter(pass => pass.command === "xelatex").length;
    await write(`${job}.aux`, options.aux ?? "\\relax\n");
    await write(`${job}.log`, `log of pass ${number}\n`);
    await write(`${job}.pdf`, "%PDF-1.5 played\n");
    return { code: options.xelatexCode ?? 0, output: options.xelatexOutputs?.[number - 1] ?? `pass ${number}\n`, lingering: false };
  };
  return { passes, runPass };
}
const base64 = (text: string | Buffer) => Buffer.from(text).toString("base64");
const never = () => new AbortController().signal;
const sequence = (passes: PlayedPass[]) => passes.map(pass => [pass.command, pass.args.at(-1), pass.cwd]);

test("M13a B1: a main file in a subdirectory and files with subdirectories are placed as given and the passes run in its directory under its job name; BibTeX auto runs after the first pass only when its .aux names a database; never does not; without the new inputs the passes are as before", async t => {
  const scratchRoot = await tempDirectory(t);
  const files = [{ path: "paper/main.tex", bytes: Buffer.from("\\documentclass{revtex4-2}% the author's main file\n") }, { path: "paper/sections/intro.tex", bytes: Buffer.from("intro") },
    { path: "paper/refs.bib", bytes: Buffer.from("@misc{a, title={T}}\n") }, { path: "working/figures/plot.png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]) }];
  const bibdata = "\\relax\n\\citation{a}\n\\bibdata{mainNotes,refs}\n\\bibstyle{apsrev4-2}\n";
  const played = player({ aux: bibdata });
  const result = await compileWithXelatex({ tex: "", main: "paper/main.tex", files, bibtex: "auto", signal: never(), scratchRoot, runPass: played.runPass });
  assert.equal(result.failure, null);
  assert.equal(result.pdf?.toString("ascii"), "%PDF-1.5 played\n");
  assert.deepEqual(sequence(played.passes), [["xelatex", "main.tex", "paper"], ["bibtex", "main", "paper"], ["xelatex", "main.tex", "paper"], ["xelatex", "main.tex", "paper"]]);
  assert.deepEqual(played.passes[0].args, ["-no-shell-escape", "-interaction=nonstopmode", "-halt-on-error", "-file-line-error", "main.tex"]);
  assert.deepEqual(played.passes[0].files, Object.fromEntries(files.map(file => [file.path, base64(file.bytes)])), "every file at its path, byte for byte, before the first pass");
  assert.match(result.log, /--- XeLaTeX pass 1 \(xelatex, no shell escape\) exit 0 ---[\s\S]*--- BibTeX \(bibtex\) exit 0 ---[\s\S]*--- XeLaTeX pass 2 [\s\S]*--- XeLaTeX pass 3 /);
  assert.equal(result.warnings, undefined, "nothing to warn about");
  assert.deepEqual(await fs.readdir(scratchRoot), [], "the scratch directory was removed");
  // The main file as text (the Markdown manuscript's TeX) at the top of the compile directory.
  const text = player({ aux: "\\relax\n" });
  await compileWithXelatex({ tex: "% generated", main: "manuscript.tex", files: [{ path: "figure-a.png", bytes: Buffer.from("png") }], bibtex: "auto", signal: never(), scratchRoot, runPass: text.runPass });
  assert.deepEqual(sequence(text.passes), [["xelatex", "manuscript.tex", ""], ["xelatex", "manuscript.tex", ""]], "no \\bibdata: two XeLaTeX passes");
  assert.deepEqual(text.passes[0].files, { "manuscript.tex": base64("% generated"), "figure-a.png": base64("png") });
  const without = player({ aux: bibdata });
  await compileWithXelatex({ tex: "", main: "paper/main.tex", files, bibtex: "never", signal: never(), scratchRoot, runPass: without.runPass });
  assert.deepEqual(sequence(without.passes), [["xelatex", "main.tex", "paper"], ["xelatex", "main.tex", "paper"]], "never: no BibTeX whatever the .aux names");
  // As before M13a: reading.tex at the top, two passes; with a bibliography (and assets) BibTeX after the first pass whatever the .aux says.
  const legacy = player({ aux: bibdata });
  await compileWithXelatex({ tex: "x", signal: never(), scratchRoot, runPass: legacy.runPass });
  assert.deepEqual(sequence(legacy.passes), [["xelatex", "reading.tex", ""], ["xelatex", "reading.tex", ""]]);
  assert.deepEqual(legacy.passes[0].files, { "reading.tex": base64("x") });
  const withBibliography = player({ aux: "\\relax\n" });
  await compileWithXelatex({ tex: "x", bibliography: { fileName: "refs.bib", bytes: Buffer.from("@misc{a}") }, assets: [{ fileName: "fig.png", bytes: Buffer.from("png") }],
    signal: never(), scratchRoot, runPass: withBibliography.runPass });
  assert.deepEqual(sequence(withBibliography.passes), [["xelatex", "reading.tex", ""], ["bibtex", "reading", ""], ["xelatex", "reading.tex", ""], ["xelatex", "reading.tex", ""]]);
  assert.deepEqual(withBibliography.passes[0].files, { "reading.tex": base64("x"), "refs.bib": base64("@misc{a}"), "fig.png": base64("png") });
  assert.deepEqual(await fs.readdir(scratchRoot), []);
  assert.deepEqual([PDF_COMPILE_TIMEOUT_MS, MANUSCRIPT_COMPILE_TIMEOUT_MS], [180_000, 300_000], "the reading-version and manuscript time limits (runtime-defaults.md v20)");
});

test("M13a B1 (decision D13): BibTeX exit 1 or 2 with a .bbl goes on with a warning; exit 3, no exit code, or no .bbl is a failed compile that keeps the BibTeX log", async t => {
  const scratchRoot = await tempDirectory(t);
  const input = (runPass: CompileInput["runPass"]): CompileInput => ({ tex: "\\documentclass{article}", main: "paper.tex", bibtex: "auto", signal: never(), scratchRoot, runPass });
  const cases: [{ code: number | null; bbl: boolean; output?: string }, string | null, string | null][] = [
    [{ code: 0, bbl: true }, null, null],
    [{ code: 1, bbl: true, output: "Warning--missing year in b\n(There were 2 warnings)\n" }, null, "BibTeX ended with exit code 1 (2 warnings); the compile went on with the paper.bbl it wrote. Its messages are in the compile log."],
    [{ code: 2, bbl: true, output: "`journal' is a missing field\n(There were 13 error messages)\n" }, null, "BibTeX ended with exit code 2 (13 error messages); the compile went on with the paper.bbl it wrote. Its messages are in the compile log."],
    [{ code: 2, bbl: true, output: "no count line\n" }, null, "BibTeX ended with exit code 2; the compile went on with the paper.bbl it wrote. Its messages are in the compile log."],
    [{ code: 2, bbl: false }, "BibTeX ended with exit code 2 and wrote no paper.bbl.", null],
    [{ code: 1, bbl: false }, "BibTeX ended with exit code 1 and wrote no paper.bbl.", null],
    [{ code: 3, bbl: true, output: "(That was a fatal error)\n" }, "BibTeX ended with exit code 3.", null],
    [{ code: null, bbl: false }, "BibTeX ended with exit code null and wrote no paper.bbl.", null],
    [{ code: 0, bbl: false }, "BibTeX ended with exit code 0 and wrote no paper.bbl.", null],
  ];
  for (const [bibtex, failure, warning] of cases) {
    const played = player({ aux: "\\bibdata{refs}\n", bibtex });
    const result = await compileWithXelatex(input(played.runPass));
    assert.equal(result.failure, failure, JSON.stringify(bibtex));
    assert.equal(result.pdf === null, failure !== null, JSON.stringify(bibtex));
    assert.deepEqual(result.warnings, warning ? [warning] : undefined, JSON.stringify(bibtex));
    if (failure) {
      assert.deepEqual(sequence(played.passes).map(pass => pass[0]), ["xelatex", "bibtex"], "no XeLaTeX pass after a failed BibTeX");
      assert.match(result.log, /--- paper\.blg ---\nThis is the BibTeX log of the played pass\./, "the BibTeX log is kept in the compile log");
    } else assert.deepEqual(sequence(played.passes).map(pass => pass[0]), ["xelatex", "bibtex", "xelatex", "xelatex"]);
  }
  // A failing XeLaTeX pass still fails, with its own log.
  const failing = player({ aux: "\\bibdata{refs}\n", bibtex: { code: 2, bbl: true }, xelatexCode: 1 });
  const failed = await compileWithXelatex(input(failing.runPass));
  assert.equal(failed.failure, "XeLaTeX pass 1 ended with exit code 1.");
  assert.match(failed.log, /--- paper\.log ---\nlog of pass 1/);
  assert.deepEqual(await fs.readdir(scratchRoot), []);
});

test("M13a B1: undefined citations and references of the final XeLaTeX pass are warnings (lines TeX broke at 79 characters joined); those of earlier passes are not", async t => {
  const natbib = "Package natbib Warning: Citation `missingkey' on page 1 undefined on input line\n12.\n";
  assert.equal(natbib.split("\n")[0].length, 79, "the line TeX broke");
  const longKey = `LaTeX Warning: Citation \`${"k".repeat(70)}' on page 2 undefined on input line 30.`;
  const wrapped = `${longKey.slice(0, 79)}\n${longKey.slice(79)}\n`;
  const final = [natbib, wrapped, "LaTeX Warning: Reference `fig:a' on page 3 undefined on input line 40.\n", "LaTeX Warning: Reference `fig:a' on page 4 undefined on input line 41.\n",
    "Package natbib Warning: Citation `missingkey' on page 5 undefined on input line 50.\n", "LaTeX Warning: There were undefined references.\n"].join("");
  assert.deepEqual(undefinedReferenceWarnings(final), [
    `The final XeLaTeX pass reports 2 undefined citations: missingkey (page 1, 5); ${"k".repeat(70)} (page 2).`,
    "The final XeLaTeX pass reports 1 undefined reference: fig:a (page 3, 4)."]);
  assert.deepEqual(undefinedReferenceWarnings("LaTeX Warning: There were undefined references.\n"), ["The final XeLaTeX pass reports undefined references or citations; no key could be read from its output."]);
  assert.deepEqual(undefinedReferenceWarnings("Output written on paper.pdf (2 pages).\n"), []);
  const many = Array.from({ length: 45 }, (_, index) => `LaTeX Warning: Citation \`c${index}' on page 1 undefined on input line ${index}.`).join("\n");
  assert.match(undefinedReferenceWarnings(many)[0], /^The final XeLaTeX pass reports 45 undefined citations: c0 \(page 1\); .*c39 \(page 1\); and 5 more\.$/);
  // Through the compile: only the final pass counts (a first pass always reports what the .aux does not have yet).
  const scratchRoot = await tempDirectory(t);
  const played = player({ aux: "\\relax\n", xelatexOutputs: [`${natbib}LaTeX Warning: Reference \`early' on page 1 undefined on input line 2.\n`, natbib] });
  const result = await compileWithXelatex({ tex: "x", main: "paper.tex", bibtex: "auto", signal: never(), scratchRoot, runPass: played.runPass });
  assert.equal(result.failure, null);
  assert.deepEqual(result.warnings, ["The final XeLaTeX pass reports 1 undefined citation: missingkey (page 1)."]);
});

test("M13a B1: inputs that cannot be placed (absolute, .., backslashes, a device name, not .tex, colliding paths, an output of the compile, the main file twice) are refused before any pass runs or any directory is made", async t => {
  const scratchRoot = await tempDirectory(t);
  const played = player();
  const bytes = Buffer.from("x");
  const refused: Partial<CompileInput>[] = [
    { main: "/abs/main.tex" }, { main: "C:/main.tex" }, { main: "../main.tex" }, { main: "a/../main.tex" }, { main: "a\\main.tex" }, { main: "main.md" }, { main: "con.tex" }, { main: "a//main.tex" },
    { files: [{ path: "/etc/passwd", bytes }] }, { files: [{ path: "x/../../y.tex", bytes }] }, { files: [{ path: "./y.tex", bytes }] }, { files: [{ path: "y.tex.", bytes }] },
    { files: [{ path: "a:b.tex", bytes }] }, { files: [{ path: Array.from({ length: 17 }, () => "d").join("/"), bytes }] },
    { files: [{ path: "Fig.png", bytes }, { path: "fig.PNG", bytes }] }, { files: [{ path: "fig", bytes }, { path: "fig/a.png", bytes }] },
    { files: [{ path: "reading.aux", bytes }] }, { files: [{ path: "READING.pdf", bytes }] }, { files: [{ path: "reading.tex", bytes }] },
    { main: "paper/main.tex", files: [{ path: "paper/main.log", bytes }] }, { main: "paper/main.tex", files: [{ path: "paper", bytes }] },
    { assets: [{ fileName: "reading.png", bytes }] }, { assets: [{ fileName: "sub/fig.png", bytes }] }, { bibliography: { fileName: "Reading.bib", bytes } },
  ];
  for (const extra of refused)
    await assert.rejects(compileWithXelatex({ tex: "x", signal: never(), scratchRoot, runPass: played.runPass, ...extra }), /^Error: Compile (?:main file|file|asset) /, JSON.stringify(extra));
  assert.equal(played.passes.length, 0, "no pass ran");
  assert.deepEqual(await fs.readdir(scratchRoot), [], "no scratch directory was made");
  // Accepted: a .bbl of the job's name (an author's ready bibliography) and names with spaces or other letters.
  const accepted = player();
  const result = await compileWithXelatex({ tex: "", main: "Paper One.tex", files: [{ path: "Paper One.tex", bytes }, { path: "Paper One.bbl", bytes }, { path: "图/plot 1.png", bytes }],
    signal: never(), scratchRoot, runPass: accepted.runPass });
  assert.equal(result.failure, null);
  assert.deepEqual(Object.keys(accepted.passes[0].files).sort(), ["Paper One.bbl", "Paper One.tex", "图/plot 1.png"]);
});

test("M13a B1: a PDF attempt records the compile's warnings (an available or a failed attempt alike); an attempt without any has no warnings field", async t => {
  const warnings = ["BibTeX ended with exit code 2 (1 error message); the compile went on with the reading.bbl it wrote. Its messages are in the compile log."];
  let fail = false;
  const h = await startHarness(t, { texCompiler: async input => ({ pdf: fail ? null : Buffer.from(`%PDF-1.4\n% ${input.tex.length}\n%%EOF\n`), log: "played", timedOut: false, aborted: false,
    failure: fail ? "XeLaTeX pass 2 ended with exit code 1." : null, ...(input.tex.includes("Plain") ? {} : { warnings }) }) });
  const deliver = async (body: string) => {
    h.fetch.script = () => ({ content: `${body}=== AP:ISSUES-AND-REVISIONS ===\nNone.\n` });
    const taskId = (await h.call("POST", `${LW_ROUTES}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
    await h.call("POST", `${LW_ROUTES}/tasks/${taskId}/advance`, {});
    await h.service.idle(taskId);
    return (await h.call("GET", `${LW_ROUTES}/tasks/${taskId}/pdf/reference_intake`)).body.status as { status: string; attempts: { warnings?: string[] }[] };
  };
  const warned = await deliver("# Reference Intake\n\nWith warnings.\n");
  assert.equal(warned.status, "available");
  assert.deepEqual(warned.attempts[0].warnings, warnings);
  const plain = await deliver("# Reference Intake\n\nPlain.\n");
  assert.equal(Object.hasOwn(plain.attempts[0], "warnings"), false);
  fail = true;
  const failed = await deliver("# Reference Intake\n\nA failed compile with warnings.\n");
  assert.equal(failed.status, "failed");
  assert.deepEqual(failed.attempts[0].warnings, warnings);
});


/** Neutral fake I/O: no process launch, real rename, TEMP mutation, or wall-clock retry delay. */
function fakeDirectoryBarrier() {
  const directory = path.resolve("fixture-owned-parent", "fixture-owned-directory");
  const parent = path.dirname(directory);
  const directoryStat: DirectoryBarrierStat = { dev: 1n, ino: 20n, birthtimeNs: 200n, isDirectory: () => true, isSymbolicLink: () => false };
  const parentStat: DirectoryBarrierStat = { dev: 1n, ino: 10n, birthtimeNs: 100n, isDirectory: () => true, isSymbolicLink: () => false };
  const locations = new Map<string, DirectoryBarrierStat>([[parent, parentStat], [directory, directoryStat]]);
  const moves: [string, string][] = [];
  const delays: number[] = [];
  let now = 0;
  let onRename: ((from: string, to: string, attempt: number) => void) | undefined;
  const io: DirectoryBarrierIo = {
    lstat: async file => {
      const value = locations.get(file);
      if (!value) throw Object.assign(new Error("absent: " + file), { code: "ENOENT" });
      return value;
    },
    rename: async (from, to) => {
      moves.push([from, to]);
      onRename?.(from, to, moves.length);
      const value = locations.get(from);
      if (!value) throw Object.assign(new Error("absent: " + from), { code: "ENOENT" });
      if (locations.has(to)) throw Object.assign(new Error("exists: " + to), { code: "EEXIST" });
      locations.delete(from);
      locations.set(to, value);
    },
  };
  const clock: DirectoryBarrierClock = { now: () => now, delay: async ms => { delays.push(ms); now += ms; } };
  return { directory, directoryStat, locations, moves, delays, io, clock, now: () => now,
    onRename: (callback: (from: string, to: string, attempt: number) => void) => { onRename = callback; } };
}

test("fixture directory-operation barrier retries only transient failures, restores the same directory, and never relocates a process cwd", async () => {
  const fixture = fakeDirectoryBarrier();
  fixture.onRename((_from, _to, attempt) => {
    if (attempt <= 2) throw Object.assign(new Error("held"), { code: attempt === 1 ? "EBUSY" : "EPERM" });
  });
  await directoryRenameBarrier(fixture.directory, 10_000, fixture.io, fixture.clock);
  assert.deepEqual(fixture.delays, [20, 20]);
  assert.equal(fixture.moves.length, 4);
  assert.equal(fixture.locations.get(fixture.directory), fixture.directoryStat);
  assert.equal(fixture.locations.size, 2);
  assert.equal(path.dirname(fixture.moves[0][1]), path.dirname(fixture.directory));
  assert.match(path.basename(fixture.moves[0][1]), /^\..+\.release-[0-9a-f-]{36}$/);
  assert.equal(fixture.moves[3][1], fixture.directory);
});

test("fixture directory-operation barrier fails an unreleased lock at the same deadline instead of deleting or extending the cleanup window", async () => {
  const fixture = fakeDirectoryBarrier();
  fixture.onRename(() => { throw Object.assign(new Error("held forever"), { code: "EBUSY" }); });
  await assert.rejects(directoryRenameBarrier(fixture.directory, 50, fixture.io, fixture.clock), /barrier failed/);
  assert.equal(fixture.now(), 50);
  assert.deepEqual(fixture.delays, [20, 20, 10]);
  assert.equal(fixture.moves.length, 3);
  assert.equal(fixture.locations.get(fixture.directory), fixture.directoryStat);
  assert.equal(fixture.locations.size, 2);
});

test("fixture directory-operation barrier propagates a non-sharing failure without retry or deletion", async () => {
  const fixture = fakeDirectoryBarrier();
  const failure = Object.assign(new Error("device failure"), { code: "EIO" });
  fixture.onRename(() => { throw failure; });
  await assert.rejects(directoryRenameBarrier(fixture.directory, 10_000, fixture.io, fixture.clock),
    (error: unknown) => error instanceof Error && error.cause === failure);
  assert.deepEqual(fixture.delays, []);
  assert.equal(fixture.moves.length, 1);
  assert.equal(fixture.locations.get(fixture.directory), fixture.directoryStat);
});

test("fixture directory-operation barrier reports the retained probe when rename-back fails and cannot pretend original-path cleanup succeeded", async () => {
  const fixture = fakeDirectoryBarrier();
  const failure = Object.assign(new Error("restore failure"), { code: "EIO" });
  fixture.onRename((_from, _to, attempt) => { if (attempt === 2) throw failure; });
  await assert.rejects(directoryRenameBarrier(fixture.directory, 10_000, fixture.io, fixture.clock), (error: unknown) =>
    error instanceof Error && error.cause === failure && error.message.includes(fixture.moves[0][1]) && error.message.includes(fixture.directory));
  assert.equal(fixture.moves.length, 2);
  assert.equal(fixture.locations.has(fixture.directory), false);
  assert.equal(fixture.locations.get(fixture.moves[0][1]), fixture.directoryStat);
  assert.equal(fixture.locations.size, 2);
  assert.deepEqual(fixture.delays, []);
});


test("fixture grandchild cleanup rejects missing or invalid PID text and unknown status without killing an unverified PID", async () => {
  let probes = 0;
  const killed: number[] = [];
  const processIo: FixtureProcessIo = { alive: () => { probes++; return true; }, kill: pid => { killed.push(pid); } };
  const clock: DirectoryBarrierClock = { now: () => 0, delay: async () => {} };
  for (const pid of ["", "0", "-1", "1.5", "1e3", "42\n", "NaN", "Infinity", "2147483648", "9007199254740992"])
    await assert.rejects(endFixtureGrandchild(pid, 10_000, processIo, clock), /PID.*(?:invalid|range)/);
  assert.equal(probes, 0);
  assert.deepEqual(killed, []);
  const unknown = Object.assign(new Error("status permission failure"), { code: "EPERM" });
  await assert.rejects(endFixtureGrandchild("123", 10_000, { alive: () => { throw unknown; }, kill: processIo.kill }, clock),
    (error: unknown) => error === unknown);
  assert.deepEqual(killed, []);
});

test("fixture grandchild cleanup fails an unconfirmed exit at the same shared deadline instead of ignoring waitFor false", async () => {
  let now = 0;
  const delays: number[] = [];
  const killed: number[] = [];
  const processIo: FixtureProcessIo = { alive: () => true, kill: pid => { killed.push(pid); } };
  const clock: DirectoryBarrierClock = { now: () => now, delay: async ms => { delays.push(ms); now += ms; } };
  await assert.rejects(endFixtureGrandchild("123", 50, processIo, clock), /did not end within the original shared cleanup window/);
  assert.deepEqual(killed, [123]);
  assert.equal(now, 50);
  assert.deepEqual(delays, [20, 20, 10]);
});

