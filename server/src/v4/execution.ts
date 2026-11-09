import { randomUUID } from "node:crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { executionHash, executionCanonical, executionRelativePath, validateExecutionSource, validateExecutionLimits,
  V4_EXECUTION_DEFAULT_LIMITS, V4ExecutionConflictError, V4ExecutionInputError, type V4ExecutionSource, type V4ExecutionLimits } from "./programPackage.js";
import { V4ExecutionStore, requireExecutionSessionId, requireExecutionDirectory, readExecutionFile,
  executionEffectiveDeadline,
  type V4ExecutionAttempt, type V4ExecutionJournal, type V4ExecutionReceipt, type V4ExecutionScope, type V4ExecutionFileReceipt,
  type V4ExecutionInventoryObservation, type V4ExecutionResourceObservations } from "./executionStore.js";

export { V4ExecutionConflictError, V4ExecutionInputError } from "./programPackage.js";
export type { V4ExecutionSource, V4ProgramPackage, V4ExecutionInput, V4ExecutionLimits } from "./programPackage.js";
export type { V4ExecutionAttempt, V4ExecutionJournal, V4ExecutionReceipt, V4ExecutionScope } from "./executionStore.js";

const WRAPPER = "import os,runpy,sys; p=os.path.abspath(sys.argv[1]); sys.path.insert(0,os.path.dirname(p)); sys.argv=sys.argv[1:]; runpy.run_path(p,run_name='__main__')";
const LIVE = new Map<string, { abort: AbortController; ownerId: string; deadlineAt: number; extending: boolean; stopping: boolean; publishDeadline?: () => Promise<void>; extensionSettled?: Promise<void>; extensionIssues: string[] }>();
const pending = (attempt: V4ExecutionAttempt) => attempt.status === "reserved" || attempt.status === "running";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const time = () => Date.now();
const clone = <T>(value: T): T => structuredClone(value);
class WorkspaceOutputLimitError extends V4ExecutionInputError {}

export interface V4LegacyExecutionAuthorization {
  requestId: string;
  approved: true;
  scopeSha256: string;
  riskAcknowledgement: "host_execution_not_sandboxed";
}
export interface V4TaskExecutionIntent {
  requestId: string;
  scopeSha256: string;
  executionIntent: "task_start_or_continue";
}
export type V4ExecutionAuthorization = V4LegacyExecutionAuthorization | V4TaskExecutionIntent;

export function validateExecutionIntent(input: V4ExecutionAuthorization): void {
  const task = input && "executionIntent" in input;
  if (!input || Object.keys(input).some(key => !(task
    ? ["requestId", "scopeSha256", "executionIntent"]
    : ["requestId", "approved", "scopeSha256", "riskAcknowledgement"]).includes(key))
    || (task ? input.executionIntent !== "task_start_or_continue"
      : input.approved !== true || input.riskAcknowledgement !== "host_execution_not_sandboxed")
    || !/^[a-f0-9]{64}$/.test(input.scopeSha256))
    throw new V4ExecutionInputError("Execution requires exact-scope task Start/Continue intent or a valid historical approval; host execution is not sandboxed.");
  requireRequestId(input.requestId);
}

function requireRequestId(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 160) throw new V4ExecutionInputError("A bounded explicit execution requestId is required.");
  return executionHash(value);
}

function sealReceipt(value: Omit<V4ExecutionReceipt, "receiptSha256">): V4ExecutionReceipt {
  return { ...value, receiptSha256: executionHash(executionCanonical(value)) };
}

function exactFileBytes(bytes: Buffer): Pick<V4ExecutionFileReceipt, "contentBase64" | "text"> {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (Buffer.from(text, "utf8").equals(bytes) && ![...text].some(char => {
      const code = char.charCodeAt(0); return code < 32 && ![9, 10, 12, 13].includes(code);
    }))
      return { contentBase64: bytes.toString("base64"), text };
  } catch { /* Binary bytes remain exact base64; no invented textual interpretation. */ }
  return { contentBase64: bytes.toString("base64") };
}

/** Task-intent-bound host process only. This is NOT a security sandbox or a dependency installer. */
export class V4ExecutionService {
  readonly store: V4ExecutionStore;
  private readonly resolveSource: (sessionId: string) => Promise<V4ExecutionSource>;
  private readonly pythonExecutable: string;
  private readonly limits: V4ExecutionLimits;
  private readonly ownerId = randomUUID();
  private readonly owned = new Set<string>();
  private disposed = false;

  constructor(options: { rootPath: string; resolveSource: (sessionId: string) => Promise<V4ExecutionSource>; pythonExecutable: string; limits?: Partial<V4ExecutionLimits> }) {
    this.store = new V4ExecutionStore(options.rootPath);
    if (!path.isAbsolute(options.pythonExecutable)) throw new V4ExecutionInputError("Local execution requires an explicitly selected absolute interpreter path, not PATH discovery.");
    this.pythonExecutable = path.resolve(options.pythonExecutable);
    this.resolveSource = options.resolveSource;
    this.limits = { ...V4_EXECUTION_DEFAULT_LIMITS, ...options.limits };
    validateExecutionLimits(this.limits);
  }

  private key(id: string, runId: string): string {
    const root = process.platform === "win32" ? this.store.rootPath.toLowerCase() : this.store.rootPath;
    return `${root}\0${id}\0${runId}`;
  }
  private assertLive(): void { if (this.disposed) throw new V4ExecutionConflictError("Execution runtime is disposed; inspect/recover through a new runtime."); }
  read(id: string): Promise<V4ExecutionJournal | null> { return this.store.read(id); }

  private async sourceAndScope(id: string): Promise<{ source: V4ExecutionSource; scope: V4ExecutionScope }> {
    requireExecutionSessionId(id);
    const source = validateExecutionSource(await this.resolveSource(id));
    if (source.sessionId !== id) throw new V4ExecutionInputError("Resolved execution source belongs to another session.");
    const binary = await readExecutionFile(this.pythonExecutable, 128 * 1024 * 1024);
    const inherited: Record<string, string> = {};
    // Only OS loader identity is inherited. No PATH, user home, application data, proxy or credential environment.
    for (const name of ["SYSTEMROOT", "WINDIR"]) {
      const value = process.env[name];
      if (value !== undefined) inherited[name] = value;
    }
    const scope: Omit<V4ExecutionScope, "scopeSha256"> = {
      schemaVersion: "v4-execution-scope-v1", sessionId: id, stageId: source.stageId, inputFingerprint: source.inputFingerprint,
      packageArtifactId: source.packageArtifactId, packageArtifactSha256: source.packageArtifactSha256,
      packageSha256: executionHash(executionCanonical(source.programPackage)),
      ...(source.runtimeAmendment ? { runtimeAmendment: clone(source.runtimeAmendment) } : {}),
      ...(source.programAmendment ? { programAmendment: clone(source.programAmendment) } : {}),
      ...(source.hardDeadlineAt === undefined ? {} : { hardDeadlineAt: source.hardDeadlineAt }),
      codeFiles: source.programPackage.files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: executionHash(Buffer.from(file.content, "utf8")) })),
      inputs: source.inputs.map(({ evidenceArtifactId, selector, relativePath, contentBase64, sha256 }) => ({ evidenceArtifactId, selector, relativePath, sha256, bytes: Buffer.from(contentBase64, "base64").length })),
      outputContracts: clone(source.programPackage.outputContracts), interpreter: { executable: this.pythonExecutable, sha256: executionHash(binary) },
      workspace: { sessionRoot: this.store.directory(id), runDirectoryLayout: "run-N/work" },
      command: { entryPoint: source.programPackage.entryPoint, arguments: [...source.programPackage.arguments],
        argv: ["-I", "-B", "-X", "utf8", "-c", WRAPPER, source.programPackage.entryPoint, ...source.programPackage.arguments], wrapperSha256: executionHash(WRAPPER), shell: false },
      environment: { inheritedNames: Object.keys(inherited), values: { ...inherited, MPLBACKEND: "Agg", PYTHONIOENCODING: "utf-8", AUTOPHYSICIST_EXECUTION_POLICY_PATH: ".engine/runtime-policy.json" }, localDirectories: ["HOME", "USERPROFILE", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "MPLCONFIGDIR"], installDependencies: false },
      limits: clone(this.limits), isolation: "host_execution_not_sandboxed",
      enforcement: { network: "not_authorized_not_os_enforced", hostFilesystem: "not_isolated", memory: "not_enforced", processTreeTermination: "best_effort", outputMonitoring: "periodic_not_filesystem_quota" },
    };
    return { source, scope: { ...scope, scopeSha256: executionHash(executionCanonical(scope)) } };
  }

  /** Read-only approval preview. Does not create a journal, stage files or launch the interpreter. */
  async prepare(id: string): Promise<V4ExecutionScope> { return (await this.sourceAndScope(id)).scope; }

  private async mutate(id: string, update: (journal: V4ExecutionJournal) => boolean): Promise<V4ExecutionJournal> {
    for (let retry = 0; retry < 5; retry++) {
      const previous = await this.store.read(id);
      this.assertLive();
      const next = previous ? clone(previous) : { schemaVersion: "v4-execution-journal-v1" as const, sessionId: id, revision: -1, attemptLimit: this.limits.attempts, attempts: [] };
      if (!update(next)) {
        if (!previous) throw new V4ExecutionConflictError("No execution attempt exists.");
        return previous;
      }
      next.revision++;
      try { await this.store.commit(id, previous?.revision ?? -1, next); return next; }
      catch (error) { if (!(error instanceof V4ExecutionConflictError)) throw error; }
    }
    throw new V4ExecutionConflictError("Execution journal remained busy; nothing was launched by this request.");
  }

  async execute(id: string, authorization: V4ExecutionAuthorization): Promise<V4ExecutionAttempt> {
    this.assertLive();
    requireExecutionSessionId(id);
    validateExecutionIntent(authorization);
    const requestIdSha256 = requireRequestId(authorization.requestId);
    const authorizedSha = authorization.scopeSha256;
    const old = await this.store.read(id);
    const replay = old?.attempts.find(attempt => attempt.requestIdSha256 === requestIdSha256);
    if (replay) {
      if (replay.scope.scopeSha256 !== authorizedSha) throw new V4ExecutionConflictError("Execution requestId already identifies another approved scope.");
      return replay;
    }
    const { source, scope } = await this.sourceAndScope(id);
    this.assertLive();
    if (scope.scopeSha256 !== authorizedSha) throw new V4ExecutionConflictError("Code, inputs, command, environment or limits changed since approval.");
    let reserved = false;
    const journal = await this.mutate(id, next => {
      reserved = false;
      const existing = next.attempts.find(attempt => attempt.requestIdSha256 === requestIdSha256);
      if (existing) {
        if (existing.scope.scopeSha256 !== authorizedSha) throw new V4ExecutionConflictError("Execution requestId scope conflict.");
        return false;
      }
      if (next.attempts.some(item => pending(item) || LIVE.has(this.key(id, item.runId)))) throw new V4ExecutionConflictError("An active or interrupted execution exists; recover it explicitly before a new attempt.");
      if (next.attempts.length >= next.attemptLimit) throw new V4ExecutionConflictError("Execution attempt budget exhausted; no automatic retry or refund is permitted.");
      if (next.attempts.some(item => item.scope.programAmendment))
        throw new V4ExecutionConflictError("The task's single program amendment execution is already reserved; no further execution may be opened.");
      if (scope.programAmendment && (!next.attempts.length || next.attempts.some(item => item.receipt?.processExitConfirmed !== true)
        || next.attempts.some(item => item.scope.programAmendment)
        || !next.attempts.some(item => item.scope.packageArtifactId === scope.programAmendment!.basePackageArtifactId
          && item.scope.packageArtifactSha256 === scope.programAmendment!.basePackageArtifactSha256
          && executionCanonical(item.scope.limits) === executionCanonical(scope.limits))))
        throw new V4ExecutionConflictError("A program amendment may consume only the remaining original execution allowance after a confirmed original process exit, once per task.");
      const at = time();
      if (at >= (scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER)) throw new V4ExecutionConflictError("The fixed task/stage deadline expired before execution reservation.");
      next.attempts.push({ runId: `run-${next.attempts.length + 1}`, requestIdSha256, ownerId: this.ownerId, ownerPid: process.pid,
        childPid: null, status: "reserved", scope, ...("executionIntent" in authorization
          ? { initiatedAt: at, initiation: "task_start_or_continue" as const }
          : { approvedAt: at }), startedAt: null, deadlineAt: Math.min(at + scope.limits.timeoutMs, scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER), receipt: null });
      reserved = true; return true;
    });
    const attempt = journal.attempts.find(item => item.requestIdSha256 === requestIdSha256)!;
    if (!reserved) return attempt;
    const key = this.key(id, attempt.runId);
    const abort = new AbortController();
    LIVE.set(key, { abort, ownerId: this.ownerId, deadlineAt: attempt.deadlineAt, extending: false, stopping: false, extensionIssues: [] }); this.owned.add(key);
    try { return await this.run(source, attempt, abort); }
    finally { LIVE.delete(key); this.owned.delete(key); }
  }

  private runDirectory(id: string, runId: string): string {
    if (!/^run-[1-9][0-9]*$/.test(runId)) throw new V4ExecutionInputError("Unsafe execution run identity.");
    return path.join(this.store.directory(id), runId);
  }

  private async writeNew(filename: string, bytes: Buffer): Promise<void> {
    await requireExecutionDirectory(path.dirname(filename), true);
    await fs.writeFile(filename, bytes, { flag: "wx", mode: 0o600 });
  }

  private async inventory(work: string, scope: V4ExecutionScope, liveMonitor = false,
    observe?: (sample: V4ExecutionInventoryObservation) => void): Promise<Array<{ relativePath: string; bytes: number }>> {
    const known = new Map([...scope.codeFiles, ...scope.inputs].map(file => [file.relativePath.toLowerCase(), file.bytes]));
    const outputs: Array<{ relativePath: string; bytes: number }> = [];
    let total = 0; let visited = 0;
    const startedAt = time();
    let outcome: V4ExecutionInventoryObservation["outcome"] = "complete";
    const scan = async (directory: string, prefix: string): Promise<void> => {
      if (!await requireExecutionDirectory(directory)) throw new V4ExecutionInputError("Execution workspace directory disappeared.");
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        if (++visited > 4096) throw new V4ExecutionInputError("Workspace directory-entry limit exceeded.");
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        const filename = path.join(directory, entry.name);
        let stat;
        try { stat = await fs.lstat(filename); }
        catch (error) {
          // A writer may atomically publish a regular temporary output after
          // readdir. Only live scans tolerate that vanished snapshot entry;
          // accepted code/inputs and final evidence capture remain strict.
          if (liveMonitor && entry.isFile() && !known.has(relativePath.toLowerCase())
            && (error as NodeJS.ErrnoException).code === "ENOENT") continue;
          throw error;
        }
        if (stat.isSymbolicLink()) throw new V4ExecutionInputError("Linked output or workspace entry is forbidden.");
        if (stat.isDirectory()) { await scan(filename, relativePath); continue; }
        if (!stat.isFile() || stat.nlink !== 1) throw new V4ExecutionInputError("Nonregular or hard-linked workspace output is forbidden.");
        // The engine's deadline sidecar is control metadata, never a scientific output.
        if (relativePath === ".engine/runtime-policy.json" || /^\.engine\/\.runtime-policy-[a-f0-9-]+\.tmp$/.test(relativePath)) continue;
        const originalBytes = known.get(relativePath.toLowerCase());
        if (originalBytes !== undefined) {
          if (stat.size !== originalBytes) throw new V4ExecutionInputError("Approved code/input byte size changed during execution.");
          continue;
        }
        total += stat.size;
        outputs.push({ relativePath, bytes: stat.size });
        if (outputs.length > scope.limits.outputFiles || total > scope.limits.outputBytes) throw new WorkspaceOutputLimitError("Workspace output byte/file limit exceeded.");
      }
    };
    try { await scan(work, ""); return outputs; }
    catch (error) { outcome = error instanceof WorkspaceOutputLimitError ? "limit_exceeded" : "scan_error"; throw error; }
    finally {
      // Bound metadata independently of output content; unusually long paths remain
      // in the observed totals and explicit omitted counts, never silently excluded.
      const files = outputs.filter(file => file.relativePath.length <= 256).slice(0, 128);
      observe?.({ phase: liveMonitor ? "live_monitor" : "final_capture", startedAt, finishedAt: time(), outcome,
        outputBytes: total, outputFiles: outputs.length, files, omittedFiles: outputs.length - files.length,
        omittedBytes: total - files.reduce((sum, file) => sum + file.bytes, 0) });
    }
  }

  private terminate(child: ChildProcessWithoutNullStreams): void {
    if (process.platform === "win32" && child.pid) {
      const taskkill = path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "System32", "taskkill.exe");
      const killer = spawn(taskkill, ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, shell: false, stdio: "ignore" });
      killer.once("error", () => { try { child.kill(); } catch { /* best effort */ } });
    } else { try { child.kill("SIGKILL"); } catch { /* best effort */ } }
  }

  private async run(source: V4ExecutionSource, attempt: V4ExecutionAttempt, abort: AbortController): Promise<V4ExecutionAttempt> {
    const { scope } = attempt;
    const root = this.runDirectory(source.sessionId, attempt.runId);
    const work = path.join(root, "work");
    const issues: string[] = [];
    let status: V4ExecutionReceipt["status"] = "failed";
    let exitCode: number | null = null; let signal: string | null = null;
    let startedAt = time(); let termination = false; let processStarted = false; let processExitConfirmed = false;
    let runtimePolicySha256: string | null = null;
    const captured = { stdout: [] as Buffer[], stderr: [] as Buffer[], stdoutBytes: 0, stderrBytes: 0, stdoutObserved: 0, stderrObserved: 0 };
    const resourceObservations: V4ExecutionResourceObservations = {
      schemaVersion: "v4-execution-resource-observations-v1", semantics: "non_atomic_samples_not_process_peak", intervalMs: 50,
      inventorySamples: 0, maxObservedBytes: null, maxObservedFiles: null, finalInventory: null,
      firstWorkspaceLimit: null, firstInventoryError: null, stdoutLimit: null, stderrLimit: null,
    };
    const observeInventory = (sample: V4ExecutionInventoryObservation) => {
      resourceObservations.inventorySamples++;
      if (!resourceObservations.maxObservedBytes || sample.outputBytes > resourceObservations.maxObservedBytes.outputBytes) resourceObservations.maxObservedBytes = sample;
      if (!resourceObservations.maxObservedFiles || sample.outputFiles > resourceObservations.maxObservedFiles.outputFiles) resourceObservations.maxObservedFiles = sample;
      if (sample.phase === "final_capture") resourceObservations.finalInventory = sample;
      if (sample.outcome === "limit_exceeded") resourceObservations.firstWorkspaceLimit ??= sample;
      if (sample.outcome === "scan_error") resourceObservations.firstInventoryError ??= sample;
    };
    try {
      // A fresh resolver read fences stage/authority changes between approval and durable reservation.
      if ((await this.sourceAndScope(source.sessionId)).scope.scopeSha256 !== scope.scopeSha256) throw new V4ExecutionConflictError("Current execution authority changed before staging; nothing was launched.");
      this.assertLive();
      await requireExecutionDirectory(work, true);
      for (const file of source.programPackage.files) await this.writeNew(path.join(work, file.path), Buffer.from(file.content, "utf8"));
      for (const input of source.inputs) await this.writeNew(path.join(work, input.relativePath), Buffer.from(input.contentBase64, "base64"));
      for (const output of scope.outputContracts) await requireExecutionDirectory(path.dirname(path.join(work, output.relativePath)), true);
      const environmentRoot = path.join(work, ".engine");
      await requireExecutionDirectory(environmentRoot, true);
      const live = LIVE.get(this.key(source.sessionId, attempt.runId))!;
      live.publishDeadline = async () => {
        await requireExecutionDirectory(environmentRoot);
        const target = path.join(environmentRoot, "runtime-policy.json");
        const temporary = path.join(environmentRoot, `.runtime-policy-${randomUUID()}.tmp`);
        const bytes = Buffer.from(JSON.stringify({ schemaVersion: "v4-execution-runtime-policy-v1", sessionId: source.sessionId,
          runId: attempt.runId, scopeSha256: scope.scopeSha256, deadlineAt: live.deadlineAt, initialTimeoutMs: scope.limits.timeoutMs,
          source: "engine_durable_execution_journal", extensionPolicy: "explicit_user_only",
          resourceLimits: { outputBytes: scope.limits.outputBytes, outputFiles: scope.limits.outputFiles,
            stdoutBytes: scope.limits.stdoutBytes, stderrBytes: scope.limits.stderrBytes },
          outputAccounting: { scope: "work_directory", excluded: ["approved_code", "approved_inputs", "engine_runtime_policy_metadata"],
            temporaryFiles: "included", monitoring: scope.enforcement.outputMonitoring } }), "utf8");
        await this.writeNew(temporary, bytes);
        await fs.rename(temporary, target);
        runtimePolicySha256 = executionHash(bytes);
      };
      await live.publishDeadline();
      for (const file of [...scope.codeFiles, ...scope.inputs]) if (executionHash(await readExecutionFile(path.join(work, file.relativePath), file.bytes)) !== file.sha256)
        throw new V4ExecutionConflictError("Staged code/input hash differs from the approved exact bytes.");
      if ((await this.sourceAndScope(source.sessionId)).scope.scopeSha256 !== scope.scopeSha256) throw new V4ExecutionConflictError("Execution authority changed before process dispatch.");
      const current = await this.store.read(source.sessionId);
      if (this.disposed || abort.signal.aborted || !pending(current!.attempts.find(item => item.runId === attempt.runId)!)) throw new V4ExecutionConflictError("Execution was stopped before process dispatch.");
      if (time() >= live.deadlineAt) { status = "timed_out"; live.stopping = true; throw new V4ExecutionConflictError("Reserved execution deadline expired before launch."); }
      const env: NodeJS.ProcessEnv = { ...scope.environment.values };
      for (const name of scope.environment.localDirectories) env[name] = environmentRoot;
      startedAt = time();
      const child = spawn(scope.interpreter.executable, scope.command.argv,
        { cwd: work, env, shell: false, windowsHide: true });
      processStarted = !!child.pid;
      let stopReason: V4ExecutionReceipt["status"] | null = null;
      let processClosed = false;
      let terminationTimer: ReturnType<typeof setTimeout> | undefined;
      let confirmTerminationMargin: () => void = () => undefined;
      const terminationMargin = new Promise<void>(resolve => { confirmTerminationMargin = resolve; });
      const stop = (reason: V4ExecutionReceipt["status"], detail: string) => {
        if (!stopReason && !processClosed) {
          live.stopping = true;
          stopReason = reason; issues.push(detail); termination = true; this.terminate(child);
          terminationTimer = setTimeout(() => { issues.push("Process exit was not confirmed within the termination margin; host containment is not guaranteed."); confirmTerminationMargin(); }, 2500);
        }
      };
      const receive = (name: "stdout" | "stderr", raw: Buffer) => {
        const observed = `${name}Observed` as const; const bytes = `${name}Bytes` as const;
        captured[observed] += raw.length;
        const remaining = scope.limits[bytes] - captured[bytes];
        if (remaining > 0) { const chunk = raw.subarray(0, remaining); captured[name].push(Buffer.from(chunk)); captured[bytes] += chunk.length; }
        if (raw.length > remaining) {
          resourceObservations[`${name}Limit`] ??= { observedAt: time(), observedBytes: captured[observed], limitBytes: scope.limits[bytes] };
          stop("output_limit", `${name} byte limit exceeded; preserved prefix is explicitly marked truncated.`);
        }
      };
      child.stdout.on("data", (data: Buffer) => receive("stdout", data));
      child.stderr.on("data", (data: Buffer) => receive("stderr", data));
      const onAbort = () => stop("cancelled", "Explicit interruption requested; process-tree termination is best effort.");
      abort.signal.addEventListener("abort", onAbort, { once: true });
      let monitoring: Promise<void> | null = null;
      const watchdog = setInterval(() => {
        if (time() >= live.deadlineAt) stop("timed_out", "Local execution deadline exceeded, including any durably applied user extensions.");
        if (!monitoring && !stopReason && !processClosed) {
          monitoring = this.inventory(work, scope, true, observeInventory).then(() => undefined).catch(error => {
            const reason = error instanceof WorkspaceOutputLimitError ? "output_limit" : "failed";
            if (processClosed && !stopReason) { stopReason = reason; issues.push(message(error)); }
            else stop(reason, message(error));
          }).finally(() => { monitoring = null; });
        }
      }, 50);
      const completion = new Promise<void>(resolve => {
        child.once("error", error => { issues.push(message(error)); processClosed = true; status = "failed"; resolve(); });
        child.once("close", (code, cause) => { processClosed = true; processExitConfirmed = processStarted; exitCode = code; signal = cause; resolve(); });
      });
      try {
        await this.mutate(source.sessionId, journal => {
          const active = journal.attempts.find(item => item.runId === attempt.runId)!;
          if (!pending(active)) { stop("cancelled", "A durable stop fenced the launched process."); return false; }
          active.status = "running"; active.childPid = child.pid ?? null; active.startedAt = startedAt; return true;
        });
        // The watchdog reads the mutable committed deadline; the termination margin is armed by stop.
        await Promise.race([completion, terminationMargin]);
      } catch (error) {
        status = "interrupted_unknown";
        stop("interrupted_unknown", "Process started but durable runtime update failed: " + message(error));
        await Promise.race([completion, terminationMargin]);
        throw error;
      }
      finally {
        live.stopping = true; clearInterval(watchdog);
        // A traversal already in flight can observe a transient limit before close. Finish
        // it before final capture/receipt sealing rather than losing its result to a race.
        await monitoring;
        if (terminationTimer) clearTimeout(terminationTimer);
        abort.signal.removeEventListener("abort", onAbort);
      }
      status = stopReason ?? (exitCode === 0 ? "completed" : "failed");
      if (exitCode === null && status === "completed") status = "interrupted_unknown";
    } catch (error) { issues.push(message(error)); }
    const endingLive = LIVE.get(this.key(source.sessionId, attempt.runId));
    await endingLive?.extensionSettled;
    issues.push(...endingLive?.extensionIssues ?? []);
    if (this.disposed) return (await this.store.read(source.sessionId))!.attempts.find(item => item.runId === attempt.runId)!;
    const stdout = Buffer.concat(captured.stdout); const stderr = Buffer.concat(captured.stderr);
    const logDescriptor = async (name: string, bytes: Buffer): Promise<V4ExecutionFileReceipt> => {
      const relativePath = `logs/${name}.bin`; await this.writeNew(path.join(root, relativePath), bytes);
      return { relativePath, sha256: executionHash(bytes), bytes: bytes.length, ...exactFileBytes(bytes) };
    };
    const stdoutFile = await logDescriptor("stdout", stdout); const stderrFile = await logDescriptor("stderr", stderr);
    const outputs: V4ExecutionReceipt["outputs"] = [];
    try {
      if (await requireExecutionDirectory(work)) {
        // Host execution is not an OS sandbox: detect persisted modification of the
        // engine-owned policy without pretending the child lacked filesystem access.
        if (runtimePolicySha256 !== null && executionHash(await readExecutionFile(path.join(work, ".engine", "runtime-policy.json"), 64 * 1024)) !== runtimePolicySha256)
          throw new V4ExecutionInputError("Engine runtime policy changed during execution.");
        for (const expected of [...scope.codeFiles, ...scope.inputs]) {
          if (executionHash(await readExecutionFile(path.join(work, expected.relativePath), expected.bytes)) !== expected.sha256) {
            issues.push(`Approved code/input changed: ${expected.relativePath}`); status = "failed";
          }
        }
        const inventory = await this.inventory(work, scope, false, observeInventory);
        let totalBytes = 0;
        for (const file of inventory) {
          const bytes = await readExecutionFile(path.join(work, file.relativePath), Math.min(file.bytes, scope.limits.outputBytes - totalBytes));
          totalBytes += bytes.length;
          const relativePath = `outputs/${file.relativePath}`;
          await this.writeNew(path.join(root, relativePath), bytes);
          outputs.push({ relativePath, bytes: bytes.length, sha256: executionHash(bytes), ...exactFileBytes(bytes), outputId: scope.outputContracts.find(output => output.relativePath === file.relativePath)?.id ?? null });
        }
      }
    } catch (error) {
      issues.push("Output capture incomplete: " + message(error));
      if (status === "completed") status = error instanceof WorkspaceOutputLimitError ? "output_limit" : "failed";
    }
    const finishedAttempt = (await this.store.read(source.sessionId))!.attempts.find(item => item.runId === attempt.runId)!;
    const receipt = sealReceipt({ schemaVersion: "v4-execution-receipt-v1", provenance: "engine_observed_host_execution", isolation: scope.isolation,
      sessionId: source.sessionId, stageId: scope.stageId, runId: attempt.runId, scopeSha256: scope.scopeSha256, inputFingerprint: scope.inputFingerprint,
      packageArtifactId: scope.packageArtifactId, packageArtifactSha256: scope.packageArtifactSha256, packageSha256: scope.packageSha256,
      ...(scope.runtimeAmendment ? { runtimeAmendment: clone(scope.runtimeAmendment) } : {}),
      ...(scope.programAmendment ? { programAmendment: clone(scope.programAmendment) } : {}),
      executionTiming: { initialDeadlineAt: attempt.deadlineAt, effectiveDeadlineAt: executionEffectiveDeadline(finishedAttempt),
        extensions: clone(finishedAttempt.deadlineExtensions ?? []), deliveries: clone(finishedAttempt.deadlineDeliveries ?? []) },
      resourceObservations,
      status, startedAt, processStarted, processExitConfirmed, finishedAt: time(), exitCode, signal,
      stdout: { ...stdoutFile, observedBytes: captured.stdoutObserved, truncated: captured.stdoutObserved > stdout.length },
      stderr: { ...stderrFile, observedBytes: captured.stderrObserved, truncated: captured.stderrObserved > stderr.length },
      codeFiles: clone(scope.codeFiles), inputs: clone(scope.inputs), outputs,
      missingOutputIds: scope.outputContracts.filter(output => !outputs.some(file => file.outputId === output.id)).map(output => output.id),
      issues, processTreeTermination: termination ? "best_effort_requested" : "not_requested", scientificValidation: "not_performed" });
    const completed = await this.mutate(source.sessionId, journal => {
      const active = journal.attempts.find(item => item.runId === attempt.runId)!;
      if (!pending(active)) return false;
      active.status = receipt.status; active.receipt = receipt; return true;
    });
    return completed.attempts.find(item => item.runId === attempt.runId)!;
  }

  /** Exact journal-bound files only; no caller-selected paths or locally invented execution success. */
  async readReceiptFile(id: string, runId: string, relativePath: string): Promise<Buffer> {
    const journal = await this.store.read(id);
    const receipt = journal?.attempts.find(attempt => attempt.runId === runId)?.receipt;
    if (!receipt) throw new V4ExecutionInputError("No committed execution receipt exists.");
    const descriptor = [receipt.stdout, receipt.stderr, ...receipt.outputs].find(file => file.relativePath === relativePath);
    if (!descriptor) throw new V4ExecutionInputError("File is not bound by the committed execution receipt.");
    executionRelativePath(relativePath);
    const bytes = await readExecutionFile(path.join(this.runDirectory(id, runId), relativePath), descriptor.bytes);
    if (bytes.length !== descriptor.bytes || executionHash(bytes) !== descriptor.sha256) throw new V4ExecutionInputError("Execution receipt file hash changed.");
    return bytes;
  }

  async extend(id: string, input: { requestId: string; runId: string; additionalMs: 1800000 | 3600000; expectedExecutionRevision?: number; expectedDeadlineAt?: number; expectedResearchRevision?: number }): Promise<V4ExecutionAttempt> {
    this.assertLive(); requireExecutionSessionId(id);
    if (!input || Object.keys(input).some(key => !["requestId", "runId", "additionalMs", "expectedExecutionRevision", "expectedDeadlineAt", "expectedResearchRevision"].includes(key)) || !/^run-[1-9][0-9]{0,8}$/.test(input.runId)
      || ![1800000, 3600000].includes(input.additionalMs)
      || input.expectedExecutionRevision !== undefined && (!Number.isSafeInteger(input.expectedExecutionRevision) || input.expectedExecutionRevision < 0)
      || input.expectedDeadlineAt !== undefined && !Number.isSafeInteger(input.expectedDeadlineAt)) throw new V4ExecutionInputError("Explicit execution extension requires an exact run, request identity and +30 minutes or +1 hour.");
    if (input.expectedResearchRevision !== undefined && (!Number.isSafeInteger(input.expectedResearchRevision) || input.expectedResearchRevision < 0))
      throw new V4ExecutionInputError("Execution extension research checkpoint must be a nonnegative revision.");
    const requestIdSha256 = requireRequestId(input.requestId);
    const old = await this.store.read(id);
    const replay = old?.attempts.find(item => item.deadlineExtensions?.some(extension => extension.requestIdSha256 === requestIdSha256));
    if (replay) {
      const extension = replay.deadlineExtensions!.find(item => item.requestIdSha256 === requestIdSha256)!;
      if (replay.runId !== input.runId || extension.additionalMs !== input.additionalMs || extension.expectedExecutionRevision !== input.expectedExecutionRevision
        || extension.expectedDeadlineAt !== input.expectedDeadlineAt || extension.expectedResearchRevision !== input.expectedResearchRevision) throw new V4ExecutionConflictError("Extension request identity already binds another run, duration or checkpoint.");
      const delivery = replay.deadlineDeliveries?.find(item => item.requestIdSha256 === requestIdSha256);
      if (delivery?.status !== "applied") throw new V4ExecutionConflictError("The prior extension was recorded but not confirmed applied; no deadline was silently renewed.");
      return replay;
    }
    const live = LIVE.get(this.key(id, input.runId));
    if (!live || live.extending || live.stopping || live.abort.signal.aborted || time() >= live.deadlineAt)
      throw new V4ExecutionConflictError("Only a live unexpired execution can receive extra time; expired, interrupted or completed work cannot be resurrected.");
    const recordedAt = time();
    live.extending = true;
    let settle!: () => void;
    live.extensionSettled = new Promise<void>(resolve => { settle = resolve; });
    try {
      const updated = await this.mutate(id, journal => {
        const active = journal.attempts.find(item => item.runId === input.runId);
        if (input.expectedExecutionRevision !== undefined && input.expectedExecutionRevision !== journal.revision
          || input.expectedDeadlineAt !== undefined && input.expectedDeadlineAt !== active?.deadlineAt)
          throw new V4ExecutionConflictError("Execution timing changed; refresh before adding time.");
        if (!active || !pending(active) || active.deadlineAt !== live.deadlineAt || recordedAt >= active.deadlineAt
          || time() >= active.deadlineAt || live.stopping || live.abort.signal.aborted)
          throw new V4ExecutionConflictError("The execution changed or expired before the extension was committed.");
        if (journal.attempts.some(item => item.requestIdSha256 === requestIdSha256 || item.control?.requestIdSha256 === requestIdSha256
          || item.deadlineExtensions?.some(extension => extension.requestIdSha256 === requestIdSha256)))
          throw new V4ExecutionConflictError("This request identity already binds an execution action.");
        const extensions = active.deadlineExtensions ??= [];
        if (active.deadlineAt + input.additionalMs > (active.scope.hardDeadlineAt ?? Number.MAX_SAFE_INTEGER))
          throw new V4ExecutionConflictError("Extra execution time cannot extend the fixed research task/stage ceiling.");
        if (extensions.length >= 100) throw new V4ExecutionConflictError("The bounded execution extension journal is full.");
        extensions.push({ requestIdSha256, recordedAt, additionalMs: input.additionalMs, previousDeadlineAt: active.deadlineAt,
          effectiveDeadlineAt: active.deadlineAt + input.additionalMs, provenance: "explicit_user_extension",
          ...(input.expectedExecutionRevision === undefined ? {} : { expectedExecutionRevision: input.expectedExecutionRevision }),
          ...(input.expectedDeadlineAt === undefined ? {} : { expectedDeadlineAt: input.expectedDeadlineAt }),
          ...(input.expectedResearchRevision === undefined ? {} : { expectedResearchRevision: input.expectedResearchRevision }) });
        active.deadlineAt += input.additionalMs; return true;
      });
      const active = updated.attempts.find(item => item.runId === input.runId)!;
      const previousDeadlineAt = active.deadlineExtensions!.at(-1)!.previousDeadlineAt;
      const appliedAt = time();
      let unavailable = live.stopping || live.abort.signal.aborted || appliedAt >= previousDeadlineAt;
      let deliveryReason = unavailable ? "The prior execution deadline expired or the process stopped before the durable grant could be delivered; extra time was not applied." : null;
      if (!unavailable) {
        // Apply only after the grant is durable and while the original timer is still live.
        // Do not postpone the old watchdog during disk I/O: it remains authoritative until this point.
        live.deadlineAt = active.deadlineAt;
        try { await live.publishDeadline?.(); }
        catch (error) {
          unavailable = true; deliveryReason = "The durable extra-time grant could not be delivered to the runtime policy file; the process was interrupted: " + message(error);
          live.abort.abort();
        }
      }
      if (unavailable) live.extensionIssues.push(deliveryReason!);
      const delivery = await this.mutate(id, journal => {
        const current = journal.attempts.find(item => item.runId === input.runId)!;
        if (!pending(current)) throw new V4ExecutionConflictError("Execution stopped before extra-time delivery; no process was resumed.");
        (current.deadlineDeliveries ??= []).push({ requestIdSha256, recordedAt: appliedAt, status: unavailable ? "not_applied" : "applied", reason: deliveryReason });
        return true;
      });
      if (unavailable) throw new V4ExecutionConflictError(deliveryReason!);
      return delivery.attempts.find(item => item.runId === input.runId)!;
    } catch (error) {
      if (live.deadlineAt !== old?.attempts.find(item => item.runId === input.runId)?.deadlineAt) {
        live.extensionIssues.push("An extra-time operation failed after its durable grant; runtime delivery may be incomplete and the process was interrupted: " + message(error));
        live.abort.abort();
      }
      throw error;
    } finally { live.extending = false; settle(); }
  }

  async recover(id: string, input: { requestId: string }): Promise<V4ExecutionAttempt> {
    this.assertLive();
    const requestIdSha256 = requireRequestId(input.requestId);
    const result = await this.mutate(id, journal => {
      const replay = journal.attempts.find(item => item.control?.requestIdSha256 === requestIdSha256);
      if (replay) {
        if (replay.control?.kind !== "recover") throw new V4ExecutionConflictError("This control requestId already identifies a different execution action.");
        return false;
      }
      const active = journal.attempts.at(-1);
      if (!active) throw new V4ExecutionInputError("No execution exists to recover.");
      if (!pending(active)) return false;
      const owner = LIVE.get(this.key(id, active.runId));
      if (owner) throw new V4ExecutionConflictError("A live execution owner still exists; recovery cannot steal it.");
      if (active.ownerPid !== process.pid) {
        try { process.kill(active.ownerPid, 0); throw new V4ExecutionConflictError("The recorded execution host process is still alive; no recovery or PID kill was attempted."); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
      }
      active.status = "interrupted_unknown";
      active.control = { requestIdSha256, kind: "recover" };
      return true;
    });
    return result.attempts.find(item => item.control?.requestIdSha256 === requestIdSha256) ?? result.attempts.at(-1)!;
  }

  async cancel(id: string, input: { requestId: string; runId: string }): Promise<V4ExecutionAttempt> {
    this.assertLive();
    requireExecutionSessionId(id);
    if (!input || Object.keys(input).sort().join() !== "requestId,runId" || !/^run-[1-9][0-9]{0,8}$/.test(input.runId))
      throw new V4ExecutionInputError("Execution cancellation requires one exact run and request identity.");
    const requestIdSha256 = requireRequestId(input.requestId);
    // An explicit bounded stop must reach its owned process even when journal storage is failing.
    // This cannot stop another run or a foreign PID; persistence failures remain visible to the caller.
    LIVE.get(this.key(id, input.runId))?.abort.abort();
    const result = await this.mutate(id, journal => {
      const replay = journal.attempts.find(item => item.control?.requestIdSha256 === requestIdSha256);
      if (replay && (replay.control?.kind !== "cancel" || replay.runId !== input.runId))
        throw new V4ExecutionConflictError("This control requestId already identifies a different execution action or run.");
      const active = journal.attempts.find(attempt => attempt.runId === input.runId);
      if (!active) throw new V4ExecutionInputError("Unknown execution run.");
      if (!pending(active)) return false;
      active.status = "cancelled"; active.control = { requestIdSha256, kind: "cancel" }; return true;
    });
    return result.attempts.find(attempt => attempt.runId === input.runId)!;
  }

  dispose(): void {
    this.disposed = true;
    for (const key of this.owned) { LIVE.get(key)?.abort.abort(); LIVE.delete(key); }
    this.owned.clear();
  }
}
