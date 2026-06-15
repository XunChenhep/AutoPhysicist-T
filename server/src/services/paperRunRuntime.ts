export type ActivePaperRunSnapshot = {
  runId: string;
  sessionId: string;
  startedAt: number;
  lastHeartbeatAt: number;
  aborted: boolean;
};

export class ActivePaperRunRuntime {
  readonly runId: string;
  readonly sessionId: string;
  readonly startedAt: number;
  private lastHeartbeatAt: number;
  private readonly controller = new AbortController();

  constructor(runId: string, sessionId: string) {
    this.runId = runId;
    this.sessionId = sessionId;
    this.startedAt = Date.now();
    this.lastHeartbeatAt = this.startedAt;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  snapshot(): ActivePaperRunSnapshot {
    return {
      runId: this.runId,
      sessionId: this.sessionId,
      startedAt: this.startedAt,
      lastHeartbeatAt: this.lastHeartbeatAt,
      aborted: this.controller.signal.aborted,
    };
  }

  touchHeartbeat(): void {
    this.lastHeartbeatAt = Date.now();
  }

  abort(reason: string): void {
    if (this.controller.signal.aborted) {
      return;
    }

    this.controller.abort(new Error(reason));
  }

  dispose(): void {}
}

export class PaperRunRuntimeRegistry {
  private readonly activeRunsById = new Map<string, ActivePaperRunRuntime>();
  private readonly activeRunIdsBySession = new Map<string, string>();

  start(runId: string, sessionId: string): ActivePaperRunRuntime {
    const existingRunId = this.activeRunIdsBySession.get(sessionId);
    if (existingRunId) {
      this.release(existingRunId);
    }

    const runtime = new ActivePaperRunRuntime(runId, sessionId);
    this.activeRunsById.set(runId, runtime);
    this.activeRunIdsBySession.set(sessionId, runId);
    return runtime;
  }

  get(runId: string): ActivePaperRunRuntime | null {
    return this.activeRunsById.get(runId) ?? null;
  }

  getBySession(sessionId: string): ActivePaperRunRuntime | null {
    const runId = this.activeRunIdsBySession.get(sessionId);
    return runId ? this.activeRunsById.get(runId) ?? null : null;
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
