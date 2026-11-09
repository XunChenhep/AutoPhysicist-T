// Fake program processes for the quick layer (M11a): the real program execution (tools/python.ts) with its process start
// and process-tree termination replaced through its test seams (spawnProcess, terminateTree, processNaming). A fake
// program writes its standard output and standard error to its pipes (M11a review, chunk 5: the executor writes them to
// the run's real output files, stdout.txt and stderr.txt beside exit.json, up to the output limit), creates files in its
// real working directory and writes exit.json like the runpy wrapper, so every record, output file and registration is
// the executor's own; only the interpreter is absent. Like a real process it emits exit, then close once its pipes ended.
// F1 (flow 1.5.0): the listing of the interpreter's installed packages at a save of the execution configuration is faked too
// (probeEnvironment: `listing` says what the fake interpreter prints, `probes` which interpreters were listed); it is not a program
// start (spawnCount counts program runs only).
// Real interpreter runs are in the V2 layer (v2/python.real.v2.ts).
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { finished } from "node:stream/promises";
import type { SpawnOptions } from "node:child_process";
import { PythonTools, type EnvironmentProbeOutput, type ProgramProcess, type PythonToolsOptions } from "../../../src/lightweight/tools/python.js";

/** What the fake interpreter's listing prints by default: the probe's JSON line for a few packages and an installer. */
export const FAKE_LISTING: EnvironmentProbeOutput = Object.freeze({ exitCode: 0, stderr: "", failure: null,
  stdout: `${JSON.stringify({ python: "3.12.4", packages: [["numpy", "2.0.1"], ["pip", "24.0"], ["scipy", "1.14.0"]], skipped: 0 })}\n` });

/** What a fake program does once started: write output, create files, then end with a code (or "hang" until terminated). */
export interface FakeScript {
  stdout?: string;
  stderr?: string;
  /** Files created or changed in the working directory (relative to it). */
  files?: Record<string, string>;
  /** Output written after the start, piece by piece (every 20 ms), for the output limit (to standard error with `to`). */
  stream?: { piece: string; count: number; to?: "stdout" | "stderr" };
  /** One write of this many bytes ("x") to standard output at once, as a program that prints one very large string. */
  burstBytes?: number;
  /** The exit code, or "hang": the program runs until its process tree is terminated. */
  exit?: number | "hang";
  /** Whether the wrapper writes exit.json (the program ended by itself); default: when it exits. */
  marker?: boolean;
  /** Delay before exiting (ms). */
  delayMs?: number;
  /** A process the program started (outside its tree) holds its output open: the program exits, its pipes never end. */
  holdOutputOpen?: boolean;
  /**
   * Anything else the program does to disk after writing `files` (M11a review, chunk 6: change a file's times only, remove
   * files, make a hard link, write into its local directories), with its real working directory and its environment (TEMP
   * is its local directory). While `act` runs, the program is running; `isEnded` says whether it was ended meanwhile.
   */
  act?: (cwd: string, env: NodeJS.ProcessEnv, isEnded: () => boolean) => Promise<void>;
}

export interface FakeRun { pid: number; command: string; args: readonly string[]; cwd: string; env: NodeJS.ProcessEnv; script: FakeScript; ended: boolean; terminated: boolean; entrypoint: string; markerPath: string; stdio: SpawnOptions["stdio"] }

class FakeChild extends EventEmitter implements ProgramProcess {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  constructor(readonly pid: number) { super(); }
  kill(): boolean { return true; }
  unref(): void { /* nothing */ }
}

export class FakePrograms {
  readonly runs: FakeRun[] = [];
  private readonly children = new Map<number, { child: FakeChild; run: FakeRun }>();
  private nextPid = 4_100_000;
  /** Chooses the script of each start (by entrypoint name, say). */
  script: (entrypoint: string, args: readonly string[]) => FakeScript = () => ({ stdout: "fake output\n", exit: 0 });
  /** Process ids reported alive with this command line by processNaming (reconcile). */
  readonly alive = new Map<number, string>();
  readonly terminatedPids: number[] = [];
  /** F1: what the listing of an interpreter's installed packages gives (by interpreter; FAKE_LISTING by default). */
  listing: (interpreter: string) => EnvironmentProbeOutput | Promise<EnvironmentProbeOutput> = () => ({ ...FAKE_LISTING });
  /** F1: the interpreters listed, in order (never a program start). */
  readonly probes: string[] = [];

  get spawnCount(): number { return this.runs.length; }

  tools(options: PythonToolsOptions = {}): PythonTools {
    return new PythonTools({ detectPython: async () => process.execPath, terminationWaitMs: 2_000, pollMs: 10,
      spawnProcess: (command, args, spawnOptions) => this.spawn(command, args, spawnOptions),
      terminateTree: async pid => this.terminate(pid),
      processNaming: async (pid, needle) => (this.alive.has(pid) ? (this.alive.get(pid)!.includes(needle) ? "named" : "other") : "gone"),
      probeEnvironment: async interpreter => { this.probes.push(interpreter); return this.listing(interpreter); },
      ...options });
  }

  private spawn(command: string, args: readonly string[], options: SpawnOptions): ProgramProcess {
    const pid = this.nextPid++;
    const child = new FakeChild(pid);
    const c = args.indexOf("-c");
    const markerPath = args[c + 2], entrypoint = args[c + 3];
    const run: FakeRun = { pid, command, args, cwd: String(options.cwd), env: { ...options.env }, script: this.script(path.basename(entrypoint), args.slice(c + 4)),
      ended: false, terminated: false, entrypoint, markerPath, stdio: options.stdio };
    this.runs.push(run);
    this.children.set(pid, { child, run });
    const end = async (code: number | null, signal: NodeJS.Signals | null) => {
      if (run.ended) return;
      run.ended = true;
      this.children.delete(pid);
      child.emit("exit", code, signal);
      if (run.script.holdOutputOpen) return;
      // close follows once both pipes ended (their data read), as for a real process; a pipe the executor destroyed ends too.
      child.stdout.end();
      child.stderr.end();
      await Promise.all([finished(child.stdout).catch(() => undefined), finished(child.stderr).catch(() => undefined)]);
      child.emit("close", code, signal);
    };
    const write = (stream: PassThrough, text: string) => { if (!stream.destroyed && !stream.writableEnded) stream.write(text); };
    setImmediate(() => {
      child.emit("spawn");
      void (async () => {
        const script = run.script;
        if (script.stdout) write(child.stdout, script.stdout);
        if (script.stderr) write(child.stderr, script.stderr);
        if (script.burstBytes) write(child.stdout, "x".repeat(script.burstBytes));
        for (const [name, content] of Object.entries(script.files ?? {})) {
          await fs.mkdir(path.dirname(path.join(run.cwd, name)), { recursive: true });
          await fs.writeFile(path.join(run.cwd, name), content);
        }
        if (script.act) await script.act(run.cwd, run.env, () => run.ended);
        for (let index = 0; script.stream && index < script.stream.count && !run.ended; index++) {
          write(script.stream.to === "stderr" ? child.stderr : child.stdout, script.stream.piece);
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        if (run.ended || script.exit === "hang") return;
        if (script.delayMs) await new Promise(resolve => setTimeout(resolve, script.delayMs));
        if (run.ended) return;
        const code = script.exit ?? 0;
        if (script.marker !== false) await fs.writeFile(markerPath, JSON.stringify({ exitCode: code, how: "returned" }));
        await end(code, null);
      })();
    });
    (child as unknown as { endNow: typeof end }).endNow = end;
    return child;
  }

  /** Ends a fake process as the terminateTree seam does (also: a process that dies with its backend). */
  async terminate(pid: number): Promise<void> {
    this.terminatedPids.push(pid);
    this.alive.delete(pid);
    const live = this.children.get(pid);
    if (!live) return;
    live.run.terminated = true;
    await (live.child as unknown as { endNow: (code: number | null, signal: NodeJS.Signals | null) => Promise<void> }).endNow(1, null);
  }

  /** The fake processes still running (none may be left after a test). */
  get running(): FakeRun[] { return [...this.children.values()].map(item => item.run); }
}
