import { ApiRequestError, fetchBootstrap, fetchSession } from "./api";
import { isLightweightSession, isLightweightSummary } from "./lightweight/projection";
import type { BootstrapResponse, ResearchSession } from "./types";

// Only initial, read-only hydration uses this policy. Workflow and other writes
// must never be replayed automatically after an uncertain response.
const STARTUP_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 5_000];
// Initial verified journal/body reads can contend with local computation and
// Windows startup I/O. This grace applies only to the initial read-only load.
const STARTUP_REQUEST_TIMEOUT_MS = 90_000;

export interface StartupConnectionProgress {
  resource: "workspace" | "session";
  phase: "connecting" | "waiting";
  attempt: number;
  maxAttempts: number;
  retryDelayMs?: number;
}

interface StartupConnectionOptions {
  signal: AbortSignal;
  onProgress?: (progress: StartupConnectionProgress) => void;
  requestTimeoutMs?: number;
  retryDelaysMs?: readonly number[];
}

class StartupRequestTimeoutError extends Error {
  constructor() {
    super("The local server did not respond in time.");
    this.name = "StartupRequestTimeoutError";
  }
}

function aborted(): DOMException {
  return new DOMException("Connection cancelled.", "AbortError");
}

async function readWithDeadline<T>(
  read: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<T> {
  if (signal.aborted) throw aborted();
  const controller = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  const interruption = new Promise<never>((_resolve, reject) => {
    cancel = () => {
      reject(aborted());
      controller.abort();
    };
    signal.addEventListener("abort", cancel, { once: true });
    deadline = setTimeout(() => {
      reject(new StartupRequestTimeoutError());
      controller.abort();
    }, timeoutMs);
  });
  try {
    // The deadline covers response-body reads as well as connection setup.
    return await Promise.race([read(controller.signal), interruption]);
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", cancel);
  }
}

async function waitForRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw aborted();
  await new Promise<void>((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer);
      reject(aborted());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, delayMs);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function isTransientConnectionError(error: unknown): boolean {
  return error instanceof StartupRequestTimeoutError ||
    error instanceof TypeError ||
    (error instanceof ApiRequestError && [502, 503, 504].includes(error.status));
}

export function describeStartupConnectionError(error: unknown): string {
  if (error instanceof ApiRequestError && [502, 503, 504].includes(error.status)) {
    return `The local server is not ready or is temporarily unavailable (HTTP ${error.status}). Check that AutoPhysicist is running, then retry.`;
  }
  return error instanceof Error ? error.message : "Failed to load AutoPhysicist.";
}

async function readStartupResource<T>(
  resource: StartupConnectionProgress["resource"],
  read: (signal: AbortSignal) => Promise<T>,
  options: StartupConnectionOptions,
): Promise<T> {
  const retryDelays = options.retryDelaysMs ?? STARTUP_RETRY_DELAYS_MS;
  const maxAttempts = retryDelays.length + 1;
  for (let attempt = 1; ; attempt += 1) {
    if (options.signal.aborted) throw aborted();
    options.onProgress?.({ resource, phase: "connecting", attempt, maxAttempts });
    try {
      return await readWithDeadline(read, options.signal, options.requestTimeoutMs ?? STARTUP_REQUEST_TIMEOUT_MS);
    } catch (error) {
      if (options.signal.aborted) throw aborted();
      if (!isTransientConnectionError(error) || attempt >= maxAttempts) throw error;
      const retryDelayMs = retryDelays[attempt - 1];
      options.onProgress?.({ resource, phase: "waiting", attempt, maxAttempts, retryDelayMs });
      await waitForRetry(retryDelayMs, options.signal);
    }
  }
}

export async function loadStartupConnection(options: StartupConnectionOptions): Promise<{
  bootstrap: BootstrapResponse;
  session: ResearchSession | null;
}> {
  const requestedId = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("session");
  const bootstrap = await readStartupResource("workspace", fetchBootstrap, options);
  if (requestedId && !bootstrap.sessions.some(item => item.id === requestedId)) {
    throw new Error("The requested v4 project is unavailable or archived. No different project was selected.");
  }
  const sessionId = requestedId ?? bootstrap.sessions[0]?.id;
  const session = sessionId
    ? await readStartupResource("session", (signal) => fetchSession(sessionId, signal), options)
    : null;
  if (options.signal.aborted) throw aborted();
  if (bootstrap.projectListDeferred && (!isLightweightSession(session) || !isLightweightSummary(session) || session.id !== requestedId ||
    typeof session.lwSummary.archived !== "boolean" || typeof session.lwSummary.busy !== "boolean" ||
    (session.lwSummary.archived && !session.lwSummary.busy && session.lwSummary.stateClass !== "executing"))) {
    throw new Error("The requested v4 project is unavailable or archived. No different project was selected.");
  }
  return { bootstrap, session };
}
