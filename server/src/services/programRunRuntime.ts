import type { ChildProcessWithoutNullStreams } from "node:child_process";

export type ActiveProgramRunSnapshot = {
  runId: string;
  sessionId: string;
  totalTimeoutMs: number;
  remainingMs: number;
  startedAt: number;
  childAttached: boolean;
  childActive: boolean;
};

export class ActiveProgramRunRuntime {
  readonly runId: string;
  readonly sessionId: string;
  readonly startedAt: number;
  private totalTimeoutMs: number;
  private readonly controller = new AbortController();
  private child: ChildProcessWithoutNullStreams | null = null;

  constructor(runId: string, sessionId: string, initialTimeoutMs: number) {
    this.runId = runId;
    this.sessionId = sessionId;
    this.startedAt = Date.now();
    this.totalTimeoutMs = initialTimeoutMs;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  setChild(child: ChildProcessWithoutNullStreams): void {
    this.child = child;
    if (this.controller.signal.aborted && !child.killed) {
      try {
        child.kill();
      } catch {
        // Ignore late child cleanup failures.
      }
      return;
    }

    this.controller.signal.addEventListener(
      "abort",
      () => {
        if (!child.killed) {
          try {
            child.kill();
          } catch {
            // Ignore child cleanup failures during abort.
          }
        }
      },
      { once: true },
    );
  }

  extend(additionalMs: number): ActiveProgramRunSnapshot {
    this.totalTimeoutMs += additionalMs;
    return this.snapshot();
  }

  snapshot(): ActiveProgramRunSnapshot {
    return {
      runId: this.runId,
      sessionId: this.sessionId,
      totalTimeoutMs: this.totalTimeoutMs,
      remainingMs: 0,
      startedAt: this.startedAt,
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

    this.controller.abort(new Error(reason));
    if (this.child && !this.child.killed) {
      try {
        this.child.kill();
      } catch {
        // Ignore best-effort child cleanup failures.
      }
    }
  }

  dispose(): void {}
}

export class ProgramRunRuntimeRegistry {
  private readonly activeRunsById = new Map<string, ActiveProgramRunRuntime>();
  private readonly activeRunIdsBySession = new Map<string, string>();

  start(runId: string, sessionId: string, initialTimeoutMs: number): ActiveProgramRunRuntime {
    const existingRunId = this.activeRunIdsBySession.get(sessionId);
    if (existingRunId) {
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
