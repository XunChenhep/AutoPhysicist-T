type ActiveRequestSnapshot = {
  requestId: string;
  totalTimeoutMs: number;
  remainingMs: number;
};

export class ActiveRequestRuntime {
  readonly requestId: string;
  readonly startedAt: number;
  private readonly controller = new AbortController();

  constructor(requestId: string, _initialTimeoutMs: number) {
    this.requestId = requestId;
    this.startedAt = Date.now();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  extend(_additionalMs: number): ActiveRequestSnapshot {
    return this.snapshot();
  }

  snapshot(): ActiveRequestSnapshot {
    return {
      requestId: this.requestId,
      totalTimeoutMs: 0,
      remainingMs: 0,
    };
  }

  abort(reason: string): void {
    if (this.controller.signal.aborted) {
      return;
    }

    this.controller.abort(new Error(reason));
  }

  dispose(): void {}
}

export class RequestRuntimeRegistry {
  private readonly activeRequests = new Map<string, ActiveRequestRuntime>();

  start(requestId: string, initialTimeoutMs: number): ActiveRequestRuntime {
    const existing = this.activeRequests.get(requestId);
    if (existing) {
      existing.dispose();
      this.activeRequests.delete(requestId);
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

  release(requestId: string): void {
    const runtime = this.activeRequests.get(requestId);
    if (!runtime) {
      return;
    }

    runtime.dispose();
    this.activeRequests.delete(requestId);
  }
}
