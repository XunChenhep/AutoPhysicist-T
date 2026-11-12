import { DEFAULT_WORKFLOW_STEP_TIMEOUT_MS } from "../../../shared/workflow-timeouts.mjs";
import { ActiveRuntimeDeadline } from "./runtimeDeadline.js";

export type ActiveWorkflowGenerationRunSnapshot = {
  runId: string;
  sessionId: string;
  startedAt: number;
  lastHeartbeatAt: number;
  lastProgressAt: number;
  aborted: boolean;
  totalTimeoutMs: number;
  remainingMs: number;
  deadlineAt: number | null;
  noProgressDeadlineAt: number | null;
};

export class ActiveWorkflowGenerationRunRuntime {
  readonly runId: string;
  readonly sessionId: string;
  readonly startedAt: number;
  private lastHeartbeatAt: number;
  private lastProgressAt: number;
  private readonly controller = new AbortController();
  private readonly deadline: ActiveRuntimeDeadline;
  private readonly noProgressWindowMs: number;
  private noProgressDeadlineAt: number | null;

  constructor(runId: string, sessionId: string, initialTimeoutMs = DEFAULT_WORKFLOW_STEP_TIMEOUT_MS) {
    this.runId = runId;
    this.sessionId = sessionId;
    this.deadline = new ActiveRuntimeDeadline(this.controller.signal, initialTimeoutMs, () => {
      const totalTimeoutMs = this.deadline.snapshot().totalTimeoutMs;
      this.abort(`Workflow generation run exceeded its ${Math.round(totalTimeoutMs / 1000)}s time budget.`);
    });
    this.startedAt = this.deadline.startedAt;
    const deadline = this.deadline.snapshot();
    this.noProgressWindowMs = deadline.totalTimeoutMs;
    this.noProgressDeadlineAt = deadline.deadlineAt;
    this.lastHeartbeatAt = this.startedAt;
    this.lastProgressAt = this.startedAt;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  extend(additionalMs: number): ActiveWorkflowGenerationRunSnapshot {
    const previousTotalTimeoutMs = this.deadline.snapshot().totalTimeoutMs;
    const extendedDeadline = this.deadline.extend(additionalMs);
    const addedMs = extendedDeadline.totalTimeoutMs - previousTotalTimeoutMs;
    if (this.noProgressDeadlineAt !== null && addedMs > 0) {
      const extendedNoProgressDeadline = this.noProgressDeadlineAt >= Number.MAX_SAFE_INTEGER - addedMs
        ? Number.MAX_SAFE_INTEGER
        : this.noProgressDeadlineAt + addedMs;
      this.noProgressDeadlineAt = extendedDeadline.deadlineAt === null
        ? extendedNoProgressDeadline
        : Math.min(extendedNoProgressDeadline, extendedDeadline.deadlineAt);
    }
    return this.snapshot();
  }

  snapshot(): ActiveWorkflowGenerationRunSnapshot {
    const deadline = this.deadline.snapshot();
    return {
      runId: this.runId,
      sessionId: this.sessionId,
      startedAt: this.startedAt,
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastProgressAt: this.lastProgressAt,
      aborted: this.controller.signal.aborted,
      totalTimeoutMs: deadline.totalTimeoutMs,
      remainingMs: deadline.remainingMs,
      deadlineAt: deadline.deadlineAt,
      noProgressDeadlineAt: this.noProgressDeadlineAt,
    };
  }

  touchHeartbeat(): void {
    this.lastHeartbeatAt = Date.now();
  }

  touchProgress(
    options: { renewLease?: boolean } = {},
  ): ActiveWorkflowGenerationRunSnapshot {
    this.lastProgressAt = Date.now();
    if (options.renewLease) {
      const currentDeadline = this.deadline.snapshot().deadlineAt;
      if (currentDeadline !== null) {
        // A multi-call stage receives one full no-progress window after a real,
        // completed provider turn or durable checkpoint. Heartbeats and activity
        // text use the default non-renewing path, so a silent provider still times
        // out after one window. Provider/protocol loops remain bounded by their
        // existing stage fuses rather than by synthetic heartbeat traffic.
        const targetDeadline = this.lastProgressAt + this.noProgressWindowMs;
        if (targetDeadline > currentDeadline) {
          this.deadline.extend(targetDeadline - currentDeadline);
        }
      }
    }
    const deadlineAt = this.deadline.snapshot().deadlineAt;
    const nextNoProgressDeadline = this.lastProgressAt + this.noProgressWindowMs;
    this.noProgressDeadlineAt = deadlineAt === null
      ? nextNoProgressDeadline
      : Math.min(nextNoProgressDeadline, deadlineAt);
    return this.snapshot();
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

export class WorkflowGenerationRunRuntimeRegistry {
  private readonly activeRunsById = new Map<string, ActiveWorkflowGenerationRunRuntime>();
  private readonly activeRunIdsBySession = new Map<string, string>();

  start(
    runId: string,
    sessionId: string,
    initialTimeoutMs = DEFAULT_WORKFLOW_STEP_TIMEOUT_MS,
  ): ActiveWorkflowGenerationRunRuntime {
    const existingRunId = this.activeRunIdsBySession.get(sessionId);
    if (existingRunId) {
      this.abort(existingRunId, "Superseded by a newer workflow generation run.");
      this.release(existingRunId);
    }

    const runtime = new ActiveWorkflowGenerationRunRuntime(runId, sessionId, initialTimeoutMs);
    this.activeRunsById.set(runId, runtime);
    this.activeRunIdsBySession.set(sessionId, runId);
    return runtime;
  }

  get(runId: string): ActiveWorkflowGenerationRunRuntime | null {
    return this.activeRunsById.get(runId) ?? null;
  }

  getBySession(sessionId: string): ActiveWorkflowGenerationRunRuntime | null {
    const runId = this.activeRunIdsBySession.get(sessionId);
    return runId ? this.activeRunsById.get(runId) ?? null : null;
  }

  extend(runId: string, additionalMs: number): ActiveWorkflowGenerationRunSnapshot | null {
    const runtime = this.activeRunsById.get(runId);
    return runtime ? runtime.extend(additionalMs) : null;
  }

  extendBySession(sessionId: string, additionalMs: number): ActiveWorkflowGenerationRunSnapshot | null {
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
