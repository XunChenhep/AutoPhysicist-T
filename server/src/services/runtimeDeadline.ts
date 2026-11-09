import { NODE_TIMER_MAX_MS } from "../../../shared/workflow-timeouts.mjs";

export type RuntimeDeadlineSnapshot = {
  startedAt: number;
  deadlineAt: number | null;
  totalTimeoutMs: number;
  remainingMs: number;
};

export type RuntimeDeadlineExtension = RuntimeDeadlineSnapshot & {
  addedMs: number;
  source: "manual_extension" | "lease_renewal";
};

type RuntimeDeadlineExtensionListener = (extension: RuntimeDeadlineExtension) => void;

export type RuntimeAwareNoProgressCause = "no_progress" | "runtime_deadline";

const runtimeDeadlinesBySignal = new WeakMap<AbortSignal, ActiveRuntimeDeadline>();

/** Normalize a duration before it reaches Node's signed 32-bit timer boundary. */
export function normalizeRuntimeDurationMs(durationMs: number): number {
  if (Number.isNaN(durationMs) || durationMs <= 0) {
    return 0;
  }
  if (!Number.isFinite(durationMs) || durationMs >= NODE_TIMER_MAX_MS) {
    return NODE_TIMER_MAX_MS;
  }
  return Math.min(NODE_TIMER_MAX_MS, Math.max(0, Math.round(durationMs)));
}

/** Convert a public seconds value without allowing multiplication overflow to disable a timeout. */
export function secondsToRuntimeMilliseconds(seconds: number): number {
  if (Number.isNaN(seconds) || seconds <= 0) {
    return 0;
  }
  if (!Number.isFinite(seconds) || seconds >= NODE_TIMER_MAX_MS / 1_000) {
    return NODE_TIMER_MAX_MS;
  }
  return normalizeRuntimeDurationMs(seconds * 1_000);
}

/** Add two timer durations with a deterministic finite ceiling. */
export function saturatingAddRuntimeDurationMs(currentMs: number, additionalMs: number): number {
  const current = normalizeRuntimeDurationMs(currentMs);
  const additional = normalizeRuntimeDurationMs(additionalMs);
  return current >= NODE_TIMER_MAX_MS - additional
    ? NODE_TIMER_MAX_MS
    : current + additional;
}

function addDurationToTimestamp(timestamp: number, durationMs: number): number {
  return timestamp >= Number.MAX_SAFE_INTEGER - durationMs
    ? Number.MAX_SAFE_INTEGER
    : timestamp + durationMs;
}

/**
 * One extendable, finite runtime deadline. Extensions synchronously notify active
 * provider calls so their already-armed no-progress timer can move with the run.
 */
export class ActiveRuntimeDeadline {
  readonly startedAt: number;
  private readonly leaseWindowMs: number;
  private totalTimeoutMs: number;
  private deadlineAt: number | null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private readonly extensionListeners = new Set<RuntimeDeadlineExtensionListener>();

  constructor(
    private readonly signal: AbortSignal,
    initialTimeoutMs: number,
    private readonly onElapsed: () => void,
  ) {
    this.startedAt = Date.now();
    this.leaseWindowMs = normalizeRuntimeDurationMs(initialTimeoutMs);
    this.totalTimeoutMs = this.leaseWindowMs;
    this.deadlineAt = this.totalTimeoutMs > 0
      ? addDurationToTimestamp(this.startedAt, this.totalTimeoutMs)
      : null;
    runtimeDeadlinesBySignal.set(signal, this);
    this.armTimer();
  }

  extend(additionalMs: number): RuntimeDeadlineSnapshot {
    return this.applyExtension(additionalMs, "manual_extension");
  }

  private applyExtension(
    additionalMs: number,
    source: RuntimeDeadlineExtension["source"],
  ): RuntimeDeadlineSnapshot {
    if (this.disposed || this.signal.aborted || this.deadlineAt === null) {
      return this.snapshot();
    }
    const nextTotalTimeoutMs = saturatingAddRuntimeDurationMs(this.totalTimeoutMs, additionalMs);
    const addedMs = nextTotalTimeoutMs - this.totalTimeoutMs;
    if (addedMs <= 0) {
      return this.snapshot();
    }

    this.totalTimeoutMs = nextTotalTimeoutMs;
    this.deadlineAt = addDurationToTimestamp(this.startedAt, this.totalTimeoutMs);
    this.armTimer();
    const extension = { ...this.snapshot(), addedMs, source };
    for (const listener of this.extensionListeners) {
      listener(extension);
    }
    return extension;
  }

  /**
   * Give a multi-call owner one fresh initial window after durable progress.
   * This is deliberately different from a heartbeat: callers invoke it only
   * after a provider response or a persisted checkpoint. Repeated silence
   * therefore still reaches the deadline after one window.
   */
  renewLease(): RuntimeDeadlineSnapshot {
    if (
      this.disposed ||
      this.signal.aborted ||
      this.deadlineAt === null ||
      this.leaseWindowMs <= 0
    ) {
      return this.snapshot();
    }
    const targetDeadlineAt = addDurationToTimestamp(Date.now(), this.leaseWindowMs);
    if (targetDeadlineAt <= this.deadlineAt) {
      return this.snapshot();
    }
    return this.applyExtension(targetDeadlineAt - this.deadlineAt, "lease_renewal");
  }

  snapshot(): RuntimeDeadlineSnapshot {
    return {
      startedAt: this.startedAt,
      deadlineAt: this.deadlineAt,
      totalTimeoutMs: this.totalTimeoutMs,
      remainingMs: this.deadlineAt === null ? 0 : Math.max(0, this.deadlineAt - Date.now()),
    };
  }

  subscribe(listener: RuntimeDeadlineExtensionListener): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.extensionListeners.add(listener);
    return () => this.extensionListeners.delete(listener);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.extensionListeners.clear();
    if (runtimeDeadlinesBySignal.get(this.signal) === this) {
      runtimeDeadlinesBySignal.delete(this.signal);
    }
  }

  private armTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.deadlineAt === null || this.signal.aborted) {
      return;
    }
    const delay = normalizeRuntimeDurationMs(Math.max(1, this.deadlineAt - Date.now()));
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.signal.aborted) {
        this.onElapsed();
      }
    }, delay);
    this.timer.unref?.();
  }
}

/** A provider no-progress timer that follows extensions of its parent workflow runtime. */
export class RuntimeAwareNoProgressTimer {
  private naturalNoProgressDeadlineAt: number;
  private deadlineAt: number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly unsubscribeRuntimeDeadline: () => void;

  constructor(
    private readonly signal: AbortSignal | undefined,
    private readonly timeoutMs: number,
    private readonly onElapsed: (cause: RuntimeAwareNoProgressCause) => void,
  ) {
    const initialDeadlines = this.resolveDeadlinesFromNow();
    this.naturalNoProgressDeadlineAt = initialDeadlines.naturalNoProgressDeadlineAt;
    this.deadlineAt = initialDeadlines.deadlineAt;
    this.unsubscribeRuntimeDeadline = subscribeToRuntimeDeadlineExtensions(signal, (extension) => {
      // A manual operator extension moves every active provider timeout. A
      // provider-response renewal belongs only to the call that reported the
      // progress; letting it move sibling timers would allow unrelated silent
      // calls to remain alive on another call's responses.
      if (extension.source === "lease_renewal") {
        return;
      }
      this.naturalNoProgressDeadlineAt = addDurationToTimestamp(
        this.naturalNoProgressDeadlineAt,
        extension.addedMs,
      );
      const extendedDeadline = addDurationToTimestamp(this.deadlineAt, extension.addedMs);
      this.deadlineAt = extension.deadlineAt === null
        ? extendedDeadline
        : Math.min(extendedDeadline, extension.deadlineAt);
      this.armTimer();
    });
    this.armTimer();
  }

  touchProgress(): void {
    // A call-local timer is touched only for durable provider progress. Renew
    // the owning request/generation lease first so a completed turn in a
    // multi-call stage cannot be clipped by the original outer deadline.
    renewRuntimeDeadlineLease(this.signal);
    const deadlines = this.resolveDeadlinesFromNow();
    this.naturalNoProgressDeadlineAt = deadlines.naturalNoProgressDeadlineAt;
    this.deadlineAt = deadlines.deadlineAt;
    this.armTimer();
  }

  snapshot(): { deadlineAt: number; remainingMs: number } {
    return {
      deadlineAt: this.deadlineAt,
      remainingMs: Math.max(0, this.deadlineAt - Date.now()),
    };
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.unsubscribeRuntimeDeadline();
  }

  private resolveDeadlinesFromNow(): {
    naturalNoProgressDeadlineAt: number;
    deadlineAt: number;
  } {
    const naturalNoProgressDeadlineAt = addDurationToTimestamp(
      Date.now(),
      normalizeRuntimeDurationMs(this.timeoutMs),
    );
    const runtimeDeadlineAt = getRuntimeDeadlineSnapshot(this.signal)?.deadlineAt;
    return {
      naturalNoProgressDeadlineAt,
      deadlineAt: runtimeDeadlineAt === null || runtimeDeadlineAt === undefined
        ? naturalNoProgressDeadlineAt
        : Math.min(naturalNoProgressDeadlineAt, runtimeDeadlineAt),
    };
  }

  private armTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.signal?.aborted) {
      return;
    }
    const delay = normalizeRuntimeDurationMs(Math.max(1, this.deadlineAt - Date.now()));
    this.timer = setTimeout(() => {
      this.timer = null;
      if (Date.now() < this.deadlineAt && !this.signal?.aborted) {
        this.armTimer();
        return;
      }
      if (!this.signal?.aborted) {
        this.onElapsed(
          this.deadlineAt < this.naturalNoProgressDeadlineAt
            ? "runtime_deadline"
            : "no_progress",
        );
      }
    }, delay);
    this.timer.unref?.();
  }
}

export function getRuntimeDeadlineSnapshot(signal?: AbortSignal): RuntimeDeadlineSnapshot | null {
  return signal ? runtimeDeadlinesBySignal.get(signal)?.snapshot() ?? null : null;
}

export function renewRuntimeDeadlineLease(signal?: AbortSignal): RuntimeDeadlineSnapshot | null {
  return signal ? runtimeDeadlinesBySignal.get(signal)?.renewLease() ?? null : null;
}

export function subscribeToRuntimeDeadlineExtensions(
  signal: AbortSignal | undefined,
  listener: RuntimeDeadlineExtensionListener,
): () => void {
  const deadline = signal ? runtimeDeadlinesBySignal.get(signal) : undefined;
  return deadline ? deadline.subscribe(listener) : () => undefined;
}
