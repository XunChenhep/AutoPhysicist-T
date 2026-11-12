import type express from "express";
import { ActiveRuntimeDeadline } from "./runtimeDeadline.js";

type ActiveRequestSnapshot = {
  requestId: string;
  totalTimeoutMs: number;
  remainingMs: number;
};

export class RequestRuntimeConflictError extends Error {
  readonly requestId: string;

  constructor(requestId: string) {
    super(`A request with requestId "${requestId}" is already active.`);
    this.name = "RequestRuntimeConflictError";
    this.requestId = requestId;
  }
}

export const handleRequestRuntimeConflict: express.ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  next,
) => {
  void _request;
  if (!(error instanceof RequestRuntimeConflictError)) {
    next(error);
    return;
  }
  if (response.headersSent) {
    next(error);
    return;
  }

  response.status(409).json({
    error: error.message,
    requestId: error.requestId,
  });
};

export class ActiveRequestRuntime {
  readonly requestId: string;
  readonly startedAt: number;
  private readonly controller = new AbortController();
  private readonly deadline: ActiveRuntimeDeadline;

  constructor(requestId: string, initialTimeoutMs: number) {
    this.requestId = requestId;
    this.deadline = new ActiveRuntimeDeadline(this.controller.signal, initialTimeoutMs, () => {
      const totalTimeoutMs = this.deadline.snapshot().totalTimeoutMs;
      this.abort(`The request exceeded its ${Math.round(totalTimeoutMs / 1000)}s time budget.`);
    });
    this.startedAt = this.deadline.startedAt;
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  extend(additionalMs: number): ActiveRequestSnapshot {
    const deadline = this.deadline.extend(additionalMs);
    return {
      requestId: this.requestId,
      totalTimeoutMs: deadline.totalTimeoutMs,
      remainingMs: deadline.remainingMs,
    };
  }

  snapshot(): ActiveRequestSnapshot {
    const deadline = this.deadline.snapshot();
    return {
      requestId: this.requestId,
      totalTimeoutMs: deadline.totalTimeoutMs,
      remainingMs: deadline.remainingMs,
    };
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

export class RequestRuntimeRegistry {
  private readonly activeRequests = new Map<string, ActiveRequestRuntime>();

  start(requestId: string, initialTimeoutMs: number): ActiveRequestRuntime {
    if (this.activeRequests.has(requestId)) {
      throw new RequestRuntimeConflictError(requestId);
    }

    const runtime = new ActiveRequestRuntime(requestId, initialTimeoutMs);
    this.activeRequests.set(requestId, runtime);
    return runtime;
  }

  extend(requestId: string, additionalMs: number): ActiveRequestSnapshot | null {
    const runtime = this.activeRequests.get(requestId);
    if (!runtime) {
      return null;
    }

    return runtime.extend(additionalMs);
  }

  abort(requestId: string, reason: string): boolean {
    const runtime = this.activeRequests.get(requestId);
    if (!runtime) {
      return false;
    }

    runtime.abort(reason);
    runtime.dispose();
    this.activeRequests.delete(requestId);
    return true;
  }

  release(runtime: ActiveRequestRuntime): boolean {
    if (this.activeRequests.get(runtime.requestId) !== runtime) {
      return false;
    }

    runtime.dispose();
    this.activeRequests.delete(runtime.requestId);
    return true;
  }
}
