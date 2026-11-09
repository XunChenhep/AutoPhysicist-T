// Request spacing and bounded backoff of the source tools (implementation plan M7 item 4; charter 7.1,
// 9.3). arXiv asks for one request every three seconds (server/src/v4/acquisitionHttp.ts:19-29, which also
// spaces its own live requests); the tool executor queues its arXiv requests behind each other so that
// several searches in one tool request, or tool requests of several tasks, never go faster. Waiting in
// the queue is not a rejection and not a round, and it is not a check of the registry: the request is
// simply sent later. A request that meets a rate limit or an unavailable service is retried after the
// backoff delays below (the runtime defaults of the source tools, docs/lightweight/runtime-defaults.md);
// when it is still unavailable the actual response is kept and the operation returns "not obtained".
import { LIGHTWEIGHT_FLOW } from "../../generated/lightweightFlow.generated.js";
import { ARXIV_MINIMUM_SPACING_MS } from "../../v4/acquisitionHttp.js";

/** Time as the spacing and the backoff see it: a monotonic clock and an abortable sleep (tests inject a virtual clock). */
export interface ToolClock {
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, Math.max(0, ms));
    signal.addEventListener("abort", stop, { once: true });
  });
}

function monotonicNow(): number { return performance.now(); }

export const REAL_TOOL_CLOCK: ToolClock = Object.freeze({ now: monotonicNow, sleep: abortableSleep });

/**
 * Runtime defaults of the source tools (docs/lightweight/runtime-defaults.md section 1). searchResults,
 * retryDelaysMs and maxRetryAfterMs come from the flow definition (runtimeDefaults.sourceTools; M7 review: they
 * were constants here while the tool list told the model the search default from the definition, and build-flow
 * now checks that the description of maxResults states searchResults). retryDelaysMs: the waits before the
 * second and third attempt of a request that met HTTP 429, 502, 503 or 504 or a connection failure; a Retry-After
 * the service sends is waited for instead when it is longer, up to maxRetryAfterMs (a longer one is not waited
 * for: the request is returned as not obtained, the Retry-After named). arxivSpacingMs is arXiv's own rule
 * (acquisitionHttp.ts). userRequestLimitMs: the total time of one user tool request (service.ts runUserTool;
 * Stop and Cancel end it sooner), a service default like those of M5 that goes into no request: longer than the
 * slowest acquire within these bounds (at most 120 s of request time in all, the backoff waits of the TeX source
 * and of the PDF, and the PDF text) with room for the arXiv queue.
 */
const defined = LIGHTWEIGHT_FLOW.runtimeDefaults.sourceTools;
export const SOURCE_TOOL_DEFAULTS = Object.freeze({
  arxivSpacingMs: ARXIV_MINIMUM_SPACING_MS,
  retryDelaysMs: Object.freeze([...defined.retryDelaysMs]) as readonly number[],
  maxRetryAfterMs: defined.maxRetryAfterMs as number,
  searchResults: defined.searchResults as number,
  userRequestLimitMs: 10 * 60_000,
});

/**
 * One queue of requests to a service: each reservation gets the next free slot, at least spacingMs after the
 * previous one, taken synchronously before any wait so that concurrent operations queue behind each other.
 * A cancelled wait leaves its slot unused, which only makes the spacing more conservative.
 */
export class RequestSpacing {
  private next = Number.NEGATIVE_INFINITY;
  constructor(readonly spacingMs: number, private readonly clock: ToolClock = REAL_TOOL_CLOCK) {}
  /** Waits for the next slot; returns how long it waited (ms). */
  async reserve(signal: AbortSignal): Promise<number> {
    signal.throwIfAborted();
    const now = this.clock.now();
    const slot = Math.max(now, this.next);
    this.next = slot + this.spacingMs;
    const wait = slot - now;
    if (wait > 0) await this.clock.sleep(wait, signal);
    return wait;
  }
}

/** The arXiv queue of this process, shared by every source tool executor (arXiv's rule is per client); made on first use (no work on import). */
let arxivQueue: RequestSpacing | null = null;
export function arxivSpacing(): RequestSpacing {
  arxivQueue ??= new RequestSpacing(SOURCE_TOOL_DEFAULTS.arxivSpacingMs);
  return arxivQueue;
}

/** The wait a Retry-After header asks for (seconds, or an HTTP date), in ms; null when absent or unreadable. */
export function retryAfterMs(header: string | undefined, receivedAt: string): number | null {
  const value = header?.trim();
  if (!value) return null;
  if (/^\d{1,9}$/.test(value)) return Number(value) * 1000;
  const until = /[A-Za-z]{3}/.test(value) ? Date.parse(value) : Number.NaN;
  const from = Date.parse(receivedAt);
  return Number.isFinite(until) && Number.isFinite(from) ? Math.max(0, until - from) : null;
}
