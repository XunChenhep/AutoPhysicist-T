import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { ActiveRuntimeDeadline } from "./runtimeDeadline.js";

// Force-terminate a spawned process and any children it started. A bare child.kill() leaves
// grandchildren (e.g. a numeric-solver subprocess) orphaned on Windows; taskkill /T /F reaps the
// whole tree. Mirrors terminateSpawnedProcessTree in orchestrator.ts. Best-effort: never throws.
function terminateChildProcessTree(child: ChildProcessWithoutNullStreams): void {
  const pid = child.pid;
  try {
    if (process.platform === "win32" && typeof pid === "number") {
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }).on("error", () => {
        try {
          child.kill();
        } catch {
          /* already gone */
        }
      });
      return;
    }
    child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

export type ActiveProgramRunSnapshot = {
  runId: string;
  sessionId: string;
  totalTimeoutMs: number;
  remainingMs: number;
  startedAt: number;
  deadlineAt: number | null;
  childAttached: boolean;
  childActive: boolean;
};

export class ActiveProgramRunRuntime {
  readonly runId: string;
  readonly sessionId: string;
  readonly startedAt: number;
  private readonly controller = new AbortController();
  private readonly deadline: ActiveRuntimeDeadline;
  private child: ChildProcessWithoutNullStreams | null = null;

  constructor(runId: string, sessionId: string, initialTimeoutMs: number) {
    this.runId = runId;
    this.sessionId = sessionId;
    this.deadline = new ActiveRuntimeDeadline(this.controller.signal, initialTimeoutMs, () => {
      const totalTimeoutMs = this.deadline.snapshot().totalTimeoutMs;
      this.abort(
        `Program run exceeded its ${Math.round(totalTimeoutMs / 1000)}s time budget and was terminated.`,
      );
    });
    this.startedAt = this.deadline.startedAt;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  setChild(child: ChildProcessWithoutNullStreams): void {
    this.child = child;
    if (this.controller.signal.aborted && !child.killed) {
      terminateChildProcessTree(child);
      return;
    }

    this.controller.signal.addEventListener(
      "abort",
      () => {
        if (!child.killed) {
          terminateChildProcessTree(child);
        }
      },
      { once: true },
    );
  }

  extend(additionalMs: number): ActiveProgramRunSnapshot {
    this.deadline.extend(additionalMs);
    return this.snapshot();
  }

  snapshot(): ActiveProgramRunSnapshot {
    const deadline = this.deadline.snapshot();
    return {
      runId: this.runId,
      sessionId: this.sessionId,
      totalTimeoutMs: deadline.totalTimeoutMs,
      remainingMs: deadline.remainingMs,
      startedAt: this.startedAt,
      deadlineAt: deadline.deadlineAt,
      childAttached: this.child !== null,
      childActive: this.isChildActive(),
    };
  }

  isChildActive(): boolean {
    return Boolean(
      this.child &&
        this.child.exitCode === null &&
        this.child.signalCode === null &&
        !this.child.killed &&
        !this.controller.signal.aborted,
    );
  }

  abort(reason: string): void {
    if (this.controller.signal.aborted) {
      return;
    }

    this.deadline.dispose();
    this.controller.abort(new Error(reason));
    if (this.child && !this.child.killed) {
      terminateChildProcessTree(this.child);
    }
  }

  dispose(): void {
    this.deadline.dispose();
  }
}

export class ProgramRunRuntimeRegistry {
  private readonly activeRunsById = new Map<string, ActiveProgramRunRuntime>();
  private readonly activeRunIdsBySession = new Map<string, string>();

  start(runId: string, sessionId: string, initialTimeoutMs: number): ActiveProgramRunRuntime {
    const existingRunId = this.activeRunIdsBySession.get(sessionId);
    if (existingRunId) {
      // Abort BEFORE release: release() removes the runtime from the map, after
      // which abort() would be a no-op and the superseded Python child / loop
      // would leak as an orphan. Mirrors WorkflowGenerationRunRuntimeRegistry.
      this.abort(existingRunId, "Superseded by a newer program run.");
      this.release(existingRunId);
    }

    const runtime = new ActiveProgramRunRuntime(runId, sessionId, initialTimeoutMs);
    this.activeRunsById.set(runId, runtime);
    this.activeRunIdsBySession.set(sessionId, runId);
    return runtime;
  }

  get(runId: string): ActiveProgramRunRuntime | null {
    return this.activeRunsById.get(runId) ?? null;
  }

  getBySession(sessionId: string): ActiveProgramRunRuntime | null {
    const runId = this.activeRunIdsBySession.get(sessionId);
    return runId ? this.activeRunsById.get(runId) ?? null : null;
  }

  extend(runId: string, additionalMs: number): ActiveProgramRunSnapshot | null {
    const runtime = this.activeRunsById.get(runId);
    if (!runtime) {
      return null;
    }

    return runtime.extend(additionalMs);
  }

  extendBySession(sessionId: string, additionalMs: number): ActiveProgramRunSnapshot | null {
    const runtime = this.getBySession(sessionId);
    if (!runtime) {
      return null;
    }

    return runtime.extend(additionalMs);
  }

  abort(runId: string, reason: string): boolean {
    const runtime = this.activeRunsById.get(runId);
    if (!runtime) {
      return false;
    }

    runtime.abort(reason);
    return true;
  }

  abortBySession(sessionId: string, reason: string): boolean {
    const runtime = this.getBySession(sessionId);
    if (!runtime) {
      return false;
    }

    runtime.abort(reason);
    return true;
  }

  release(runId: string): void {
    const runtime = this.activeRunsById.get(runId);
    if (!runtime) {
      return;
    }

    runtime.dispose();
    this.activeRunsById.delete(runId);
    const activeRunId = this.activeRunIdsBySession.get(runtime.sessionId);
    if (activeRunId === runId) {
      this.activeRunIdsBySession.delete(runtime.sessionId);
    }
  }
}
