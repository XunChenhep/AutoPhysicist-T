import { Buffer } from "node:buffer";

export const DEFAULT_PUBLIC_DATA_DOWNLOAD_TOTAL_BUDGET_MS = 5 * 60_000;
export const DEFAULT_PUBLIC_DATA_DOWNLOAD_MAX_ATTEMPTS = 3;
export const DEFAULT_PUBLIC_DATA_DOWNLOAD_RETRY_AFTER_MAX_WAIT_MS = 30_000;
export const DEFAULT_PUBLIC_DATA_DOWNLOAD_RETRY_DELAYS_MS = [1_000, 2_000] as const;

export type PublicDataDownloadRetryReason =
  | "http_429"
  | "http_5xx"
  | "network"
  | "body_read"
  | "timeout";

export type PublicDataDownloadTerminationReason =
  | "success"
  | "aborted"
  | "non_retryable_http"
  | "attempts_exhausted"
  | "retry_after_exceeds_wait_cap"
  | "retry_delay_exceeds_budget"
  | "total_budget_exhausted"
  | "redirect_error"
  | "payload_rejected"
  | "request_error";

export interface PublicDataDownloadAttemptDiagnostic {
  attempt: number;
  url: string;
  redirectUrls: string[];
  status?: number;
  retryReason?: PublicDataDownloadRetryReason;
  retryDelayMs?: number;
  retryDelaySource?: "retry_after" | "deterministic_default";
  outcome: "success" | "retry_scheduled" | "terminal" | "aborted";
  error?: string;
}

export interface PublicDataDownloadDiagnostics {
  startedAtMs: number;
  deadlineAtMs: number;
  totalBudgetMs: number;
  maxAttempts: number;
  redirectCount: number;
  retryDelaysMs: number[];
  attempts: PublicDataDownloadAttemptDiagnostic[];
  terminationReason?: PublicDataDownloadTerminationReason;
}

export interface PublicDataDownloadBudget {
  startedAtMs: number;
  deadlineAtMs: number;
}

export type PublicDataDownloadFetch = (url: string, init: RequestInit) => Promise<Response>;
export type PublicDataDownloadSleep = (delayMs: number, signal?: AbortSignal) => Promise<void>;

export interface FetchPublicDataBytesWithRetryOptions {
  url: string;
  signal?: AbortSignal;
  requestInit?: RequestInit;
  totalBudgetMs?: number;
  budget?: PublicDataDownloadBudget;
  maxAttempts?: number;
  maxRedirects?: number;
  maxBytes?: number;
  retryAfterMaxWaitMs?: number;
  retryDelaysMs?: readonly number[];
  fetchImpl?: PublicDataDownloadFetch;
  sleepImpl?: PublicDataDownloadSleep;
  now?: () => number;
  validateUrl?: (url: string) => string | URL | Promise<string | URL>;
}

export interface PublicDataDownloadResult {
  bytes: Buffer;
  resolvedUrl: string;
  contentType: string;
  diagnostics: PublicDataDownloadDiagnostics;
}

export class PublicDataDownloadError extends Error {
  readonly code: PublicDataDownloadTerminationReason;
  readonly status?: number;
  readonly diagnostics: PublicDataDownloadDiagnostics;

  constructor(options: {
    message: string;
    code: PublicDataDownloadTerminationReason;
    status?: number;
    cause?: unknown;
    diagnostics: PublicDataDownloadDiagnostics;
  }) {
    super(options.message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "PublicDataDownloadError";
    this.code = options.code;
    this.status = options.status;
    this.diagnostics = options.diagnostics;
  }
}

type RetryableFailure = {
  reason: PublicDataDownloadRetryReason;
  message: string;
  status?: number;
  retryAfter?: string | null;
  cause?: unknown;
};

function nonNegativeInteger(value: number | undefined, fallback: number): number {
  const normalized = value ?? fallback;
  if (!Number.isFinite(normalized) || normalized < 0) {
    throw new TypeError("Public-data retry settings must be finite non-negative numbers.");
  }
  return Math.floor(normalized);
}

function positiveInteger(value: number | undefined, fallback: number): number {
  const normalized = nonNegativeInteger(value, fallback);
  if (normalized < 1) {
    throw new TypeError("Public-data retry settings must be at least one.");
  }
  return normalized;
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
}

function signalError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error("The public-data download was aborted.");
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signalError(signal);
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && /timeout|timed?\s*out|deadline/i.test(`${error.name} ${error.message}`);
}

function statusMessage(status: number, statusText: string): string {
  return `HTTP ${status} ${statusText}`.trim();
}

function cancelBody(response: Response): void {
  if (response.body) void response.body.cancel().catch(() => undefined);
}

function defaultSleep(delayMs: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  let onAbort: (() => void) | undefined;
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, delayMs);
    onAbort = () => {
      clearTimeout(timer);
      reject(signal ? signalError(signal) : new Error("The public-data download was aborted."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  }).finally(() => {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  });
}

async function awaitAbortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  throwIfAborted(signal);
  if (!signal) return operation;
  return await new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signalError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function createTimedSignal(parent: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  didTimeout: () => boolean;
  dispose: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = (): void => controller.abort(parent ? signalError(parent) : undefined);
  if (parent?.aborted) onParentAbort();
  else parent?.addEventListener("abort", onParentAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    const timeoutError = new Error(`Public-data operation timed out after ${timeoutMs} ms.`);
    timeoutError.name = "TimeoutError";
    controller.abort(timeoutError);
  }, timeoutMs);
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

export function parsePublicDataRetryAfterMs(
  value: string | null | undefined,
  nowMs = Date.now(),
): number | undefined {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  const seconds = Number(normalized);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const retryAtMs = Date.parse(normalized);
  return Number.isFinite(retryAtMs) ? Math.max(0, retryAtMs - nowMs) : undefined;
}

export function isRetryablePublicDataHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export function createPublicDataDownloadBudget(
  totalBudgetMs = DEFAULT_PUBLIC_DATA_DOWNLOAD_TOTAL_BUDGET_MS,
  now: () => number = Date.now,
): PublicDataDownloadBudget {
  const durationMs = positiveInteger(totalBudgetMs, DEFAULT_PUBLIC_DATA_DOWNLOAD_TOTAL_BUDGET_MS);
  if (durationMs > DEFAULT_PUBLIC_DATA_DOWNLOAD_TOTAL_BUDGET_MS) {
    throw new TypeError("Public-data downloads cannot exceed the five-minute total budget.");
  }
  const startedAtMs = now();
  return { startedAtMs, deadlineAtMs: startedAtMs + durationMs };
}

function defaultRetryDelay(attempt: number, retryDelaysMs: readonly number[]): number {
  return retryDelaysMs[Math.min(attempt - 1, retryDelaysMs.length - 1)]
    ?? 1_000 * 2 ** Math.max(0, attempt - 1);
}

/** Fetch a public payload through one deadline shared by redirects, body reads, and retries. */
export async function fetchPublicDataBytesWithRetry(
  options: FetchPublicDataBytesWithRetryOptions,
): Promise<PublicDataDownloadResult> {
  const now = options.now ?? Date.now;
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const sleepImpl = options.sleepImpl ?? defaultSleep;
  const maxAttempts = positiveInteger(options.maxAttempts, DEFAULT_PUBLIC_DATA_DOWNLOAD_MAX_ATTEMPTS);
  if (maxAttempts > DEFAULT_PUBLIC_DATA_DOWNLOAD_MAX_ATTEMPTS) {
    throw new TypeError("Public-data downloads cannot exceed three attempts per file.");
  }
  const maxRedirects = nonNegativeInteger(options.maxRedirects, 8);
  const maxBytes = options.maxBytes === undefined ? undefined : positiveInteger(options.maxBytes, options.maxBytes);
  const waitCapMs = Math.min(
    DEFAULT_PUBLIC_DATA_DOWNLOAD_RETRY_AFTER_MAX_WAIT_MS,
    nonNegativeInteger(options.retryAfterMaxWaitMs, DEFAULT_PUBLIC_DATA_DOWNLOAD_RETRY_AFTER_MAX_WAIT_MS),
  );
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_PUBLIC_DATA_DOWNLOAD_RETRY_DELAYS_MS;
  if (retryDelaysMs.some((delay) => !Number.isFinite(delay) || delay < 0)) {
    throw new TypeError("Public-data retry delays must be finite non-negative numbers.");
  }
  const budget = options.budget ?? createPublicDataDownloadBudget(options.totalBudgetMs, now);
  if (!Number.isFinite(budget.startedAtMs) || !Number.isFinite(budget.deadlineAtMs) || budget.deadlineAtMs <= budget.startedAtMs) {
    throw new TypeError("The public-data download budget must have a finite positive deadline.");
  }
  if (budget.deadlineAtMs - budget.startedAtMs > DEFAULT_PUBLIC_DATA_DOWNLOAD_TOTAL_BUDGET_MS) {
    throw new TypeError("Public-data downloads cannot exceed the five-minute total budget.");
  }
  const diagnostics: PublicDataDownloadDiagnostics = {
    startedAtMs: budget.startedAtMs,
    deadlineAtMs: budget.deadlineAtMs,
    totalBudgetMs: budget.deadlineAtMs - budget.startedAtMs,
    maxAttempts,
    redirectCount: 0,
    retryDelaysMs: [],
    attempts: [],
  };
  const fail = (
    code: PublicDataDownloadTerminationReason,
    message: string,
    status?: number,
    cause?: unknown,
  ): PublicDataDownloadError => {
    diagnostics.terminationReason = code;
    return new PublicDataDownloadError({ code, message, status, cause, diagnostics });
  };
  const remainingMs = (): number => Math.floor(budget.deadlineAtMs - now());
  const deadlineRemainingMs = remainingMs();
  if (deadlineRemainingMs <= 0) {
    throw fail("total_budget_exhausted", "Public-data download exhausted its total timeout budget.");
  }
  const deadlineSignal = createTimedSignal(options.signal, deadlineRemainingMs);

  try {
    throwIfAborted(options.signal);
    let currentUrl: string;
    try {
      const value = options.validateUrl ? options.validateUrl(options.url) : new URL(options.url);
      currentUrl = (await awaitAbortable(Promise.resolve(value), deadlineSignal.signal)).toString();
    } catch (error) {
      throwIfAborted(options.signal);
      if (deadlineSignal.didTimeout()) {
        throw fail("total_budget_exhausted", "Public-data URL validation exhausted the total timeout budget.", undefined, error);
      }
      throw fail("request_error", errorMessage(error), undefined, error);
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      throwIfAborted(options.signal);
      if (remainingMs() <= 0) throw fail("total_budget_exhausted", "Public-data download exhausted its total timeout budget.");
      const diagnostic: PublicDataDownloadAttemptDiagnostic = {
        attempt,
        url: currentUrl,
        redirectUrls: [],
        outcome: "terminal",
      };
      diagnostics.attempts.push(diagnostic);
      let failure: RetryableFailure | undefined;

      while (!failure) {
          diagnostic.url = currentUrl;
          let response: Response;
          try {
            response = await awaitAbortable(
              fetchImpl(currentUrl, { ...options.requestInit, redirect: "manual", signal: deadlineSignal.signal }),
              deadlineSignal.signal,
            );
          } catch (error) {
            throwIfAborted(options.signal);
            if (deadlineSignal.didTimeout()) {
              throw fail("total_budget_exhausted", "Public-data download exhausted its total timeout budget.", undefined, error);
            }
            const timedOut = isTimeoutError(error);
            failure = {
              reason: timedOut ? "timeout" : "network",
              message: errorMessage(error) || (timedOut ? "Public-data request timed out." : "Public-data network request failed."),
              cause: error,
            };
            break;
          }
          diagnostic.status = response.status;

          if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get("location");
            cancelBody(response);
            if (!location) throw fail("redirect_error", `HTTP ${response.status} redirect did not include a Location header.`, response.status);
            if (diagnostics.redirectCount >= maxRedirects) throw fail("redirect_error", "Public-data download exceeded the redirect limit.");
            const redirectUrl = new URL(location, currentUrl).toString();
            try {
              const validated = options.validateUrl ? options.validateUrl(redirectUrl) : new URL(redirectUrl);
              currentUrl = (await awaitAbortable(Promise.resolve(validated), deadlineSignal.signal)).toString();
            } catch (error) {
              throwIfAborted(options.signal);
              if (deadlineSignal.didTimeout()) {
                throw fail("total_budget_exhausted", "Public-data download exhausted its total timeout budget.", undefined, error);
              }
              if (isTimeoutError(error)) {
                failure = { reason: "timeout", message: errorMessage(error), cause: error };
                break;
              }
              throw fail("redirect_error", errorMessage(error), undefined, error);
            }
            diagnostics.redirectCount += 1;
            diagnostic.redirectUrls.push(currentUrl);
            continue;
          }

          if (!response.ok) {
            cancelBody(response);
            const message = statusMessage(response.status, response.statusText);
            if (!isRetryablePublicDataHttpStatus(response.status)) {
              diagnostic.error = message;
              throw fail("non_retryable_http", message, response.status);
            }
            failure = {
              reason: response.status === 429 ? "http_429" : "http_5xx",
              message,
              status: response.status,
              retryAfter: response.headers.get("retry-after"),
            };
            break;
          }

          const declaredLength = Number(response.headers.get("content-length") || "0");
          if (maxBytes !== undefined && Number.isFinite(declaredLength) && declaredLength > maxBytes) {
            cancelBody(response);
            throw fail("payload_rejected", `Public-data file declares ${declaredLength} bytes, above the ${maxBytes}-byte acquisition safety limit.`);
          }
          let bytes: Buffer;
          try {
            bytes = Buffer.from(await awaitAbortable(response.arrayBuffer(), deadlineSignal.signal));
          } catch (error) {
            throwIfAborted(options.signal);
            cancelBody(response);
            if (deadlineSignal.didTimeout()) {
              throw fail("total_budget_exhausted", "Public-data download exhausted its total timeout budget.", undefined, error);
            }
            const timedOut = isTimeoutError(error);
            failure = {
              reason: timedOut ? "timeout" : "body_read",
              message: errorMessage(error) || (timedOut ? "Public-data body read timed out." : "Public-data body read failed."),
              cause: error,
            };
            break;
          }
          if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
            throw fail("payload_rejected", `Public-data file contains ${bytes.byteLength} bytes, above the ${maxBytes}-byte acquisition safety limit.`);
          }
          diagnostic.outcome = "success";
          diagnostics.terminationReason = "success";
          return {
            bytes,
            resolvedUrl: currentUrl,
            contentType: response.headers.get("content-type")?.replace(/\s+/g, " ").trim() || "application/octet-stream",
            diagnostics,
          };
      }

      if (!failure) throw fail("request_error", "Public-data download did not produce a response.");
      diagnostic.retryReason = failure.reason;
      diagnostic.error = failure.message;
      if (remainingMs() <= 0) throw fail("total_budget_exhausted", failure.message, failure.status, failure.cause);
      if (attempt >= maxAttempts) throw fail("attempts_exhausted", failure.message, failure.status, failure.cause);

      const retryAfterMs = parsePublicDataRetryAfterMs(failure.retryAfter, now());
      const delayMs = retryAfterMs ?? defaultRetryDelay(attempt, retryDelaysMs);
      const delaySource = retryAfterMs === undefined ? "deterministic_default" : "retry_after";
      if (delaySource === "retry_after" && delayMs > waitCapMs) {
        throw fail(
          "retry_after_exceeds_wait_cap",
          `${failure.message}; Retry-After requested ${delayMs} ms, above the ${waitCapMs}-ms inline wait limit.`,
          failure.status,
          failure.cause,
        );
      }
      if (delayMs >= remainingMs()) {
        throw fail(
          "retry_delay_exceeds_budget",
          `${failure.message}; the ${delayMs}-ms retry delay does not fit in the remaining total budget.`,
          failure.status,
          failure.cause,
        );
      }
      diagnostic.retryDelayMs = delayMs;
      diagnostic.retryDelaySource = delaySource;
      diagnostic.outcome = "retry_scheduled";
      diagnostics.retryDelaysMs.push(delayMs);

      try {
        await awaitAbortable(Promise.resolve(sleepImpl(delayMs, deadlineSignal.signal)), deadlineSignal.signal);
      } catch (error) {
        throwIfAborted(options.signal);
        if (deadlineSignal.didTimeout()) {
          throw fail("total_budget_exhausted", "Public-data retry wait exhausted the total timeout budget.", undefined, error);
        }
        throw fail("request_error", errorMessage(error), undefined, error);
      }
    }
  } catch (error) {
    if (options.signal?.aborted) {
      diagnostics.terminationReason = "aborted";
      const diagnostic = diagnostics.attempts.at(-1);
      if (diagnostic) diagnostic.outcome = "aborted";
      throw signalError(options.signal);
    }
    if (deadlineSignal.didTimeout()) {
      throw fail("total_budget_exhausted", "Public-data download exhausted its total timeout budget.", undefined, error);
    }
    if (error instanceof PublicDataDownloadError) throw error;
    throw fail("request_error", errorMessage(error), undefined, error);
  } finally {
    deadlineSignal.dispose();
  }

  throw fail("request_error", "Public-data download did not reach a terminal response.");
}
