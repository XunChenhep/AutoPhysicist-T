import { DEFAULT_WORKFLOW_STEP_TIMEOUT_MS } from "../../../shared/workflow-timeouts.mjs";
import { ActiveRuntimeDeadline } from "./runtimeDeadline.js";

export type ActivePaperRunSnapshot = {
  runId: string;
  sessionId: string;
  startedAt: number;
  lastHeartbeatAt: number;
  aborted: boolean;
  totalTimeoutMs: number;
  remainingMs: number;
  deadlineAt: number | null;
};

export class ActivePaperRunRuntime {
  readonly runId: string;
  readonly sessionId: string;
  readonly startedAt: number;
  private lastHeartbeatAt: number;
  private readonly controller = new AbortController();
  private readonly deadline: ActiveRuntimeDeadline;

  constructor(runId: string, sessionId: string, initialTimeoutMs = DEFAULT_WORKFLOW_STEP_TIMEOUT_MS) {
    this.runId = runId;
    this.sessionId = sessionId;
    this.deadline = new ActiveRuntimeDeadline(this.controller.signal, initialTimeoutMs, () => {
      const totalTimeoutMs = this.deadline.snapshot().totalTimeoutMs;
      this.abort(`Paper run exceeded its ${Math.round(totalTimeoutMs / 1000)}s time budget.`);
    });
    this.startedAt = this.deadline.startedAt;
    this.lastHeartbeatAt = this.startedAt;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  extend(additionalMs: number): ActivePaperRunSnapshot {
    this.deadline.extend(additionalMs);
    return this.snapshot();
  }

  snapshot(): ActivePaperRunSnapshot {
    const deadline = this.deadline.snapshot();
    return {
      runId: this.runId,
      sessionId: this.sessionId,
      startedAt: this.startedAt,
      lastHeartbeatAt: this.lastHeartbeatAt,
      aborted: this.controller.signal.aborted,
      totalTimeoutMs: deadline.totalTimeoutMs,
      remainingMs: deadline.remainingMs,
      deadlineAt: deadline.deadlineAt,
    };
  }

  touchHeartbeat(): void {
    this.lastHeartbeatAt = Date.now();
  }

  abort(reason: string): void {
    if (this.controller.signal.aborted) {
      return;
    }

    this.deadline.dispose();
    this.controller.abort(new Error(reason));
  }

  dispose(): void {
    this.deadline.dispose();
  }
}

export class PaperRunRuntimeRegistry {
  private readonly activeRunsById = new Map<string, ActivePaperRunRuntime>();
  private readonly activeRunIdsBySession = new Map<string, string>();

  start(
    runId: string,
    sessionId: string,
    initialTimeoutMs = DEFAULT_WORKFLOW_STEP_TIMEOUT_MS,
  ): ActivePaperRunRuntime {
    const existingRunId = this.activeRunIdsBySession.get(sessionId);
    if (existingRunId) {
      // Abort BEFORE release so the superseded background drafting loop is
      // signalled to stop; release() alone leaves it running and racing the new
      // run's paperRun writes. Mirrors WorkflowGenerationRunRuntimeRegistry.
      this.abort(existingRunId, "Superseded by a newer paper run.");
      this.release(existingRunId);
    }

    const runtime = new ActivePaperRunRuntime(runId, sessionId, initialTimeoutMs);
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

  extend(runId: string, additionalMs: number): ActivePaperRunSnapshot | null {
    const runtime = this.activeRunsById.get(runId);
    return runtime ? runtime.extend(additionalMs) : null;
  }

  extendBySession(sessionId: string, additionalMs: number): ActivePaperRunSnapshot | null {
    const runtime = this.getBySession(sessionId);
    return runtime ? runtime.extend(additionalMs) : null;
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
