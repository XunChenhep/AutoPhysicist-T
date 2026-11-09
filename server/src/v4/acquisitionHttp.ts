import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

export const ACQUISITION_LIMITS = Object.freeze({ maxRequests: 16, maxResponseBytes: 16 * 1024 * 1024,
  maxTotalBytes: 24 * 1024 * 1024, requestMs: 30_000, totalMs: 120_000, maxRedirects: 3 });
export type AcquisitionLimits = { [K in keyof typeof ACQUISITION_LIMITS]: number };
export type PublicAddress = { address: string; family: number };
const arxivRecoveryScopes = new WeakMap<object, { used: boolean }>();
/** Process-local operation capability, never a serialized permission or a renewed retrieval claim. */
export function createArxivRateLimitRecoveryScope(): object {
  const scope = Object.freeze({}); arxivRecoveryScopes.set(scope, { used: false }); return scope;
}
export const ARXIV_RATE_LIMIT_RECOVERY_VERSION = "v4-arxiv-rate-limit-recovery-v1";
const ARXIV_MINIMUM_BACKOFF_MS = 3000;
/** arXiv asks for one request every three seconds; live requests to its hosts are spaced accordingly per process. */
export const ARXIV_MINIMUM_SPACING_MS = 3000;
/** Next free dispatch instant on the process monotonic clock. Reserved synchronously, before any await, so concurrent
 * operations queue behind each other instead of reading the same value and waking together. A cancelled reservation
 * leaves an unused gap, which only makes the spacing more conservative. */
let arxivNextDispatchAt = 0;
export function claimArxivDispatchSlot(now: number): number {
  const slot = arxivNextDispatchAt > now ? arxivNextDispatchAt : now;
  arxivNextDispatchAt = slot + ARXIV_MINIMUM_SPACING_MS;
  return slot;
}
export function resetArxivDispatchSpacingForTest(): void { arxivNextDispatchAt = 0; }
function abortableSleep(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(wake); signal.removeEventListener("abort", stop); reject(signal.reason); };
    const wake = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, delay);
    signal.addEventListener("abort", stop, { once: true }); if (signal.aborted) stop();
  });
}
const isArxivHost = (hostname: string): boolean => hostname === "arxiv.org" || hostname === "export.arxiv.org";
export interface AcquisitionDependencies {
  signal?: AbortSignal;
  /** Explicit test seam: never reports application live retrieval. No injected production credentials/URLs. */
  transport?: { mode: "injected_test"; send(url: string, init: RequestInit): Promise<Response> };
  resolveHost?: (hostname: string) => Promise<PublicAddress[]>;
  /** Shared only by the application across the source sub-operations of one retrieval. */
  arxivRateLimitRecoveryScope?: object;
  /** Deterministic time is permitted only alongside the explicitly injected test transport. */
  clock?: { now(): number; monotonicNow(): number; sleep(ms: number, signal: AbortSignal): Promise<void> };
}
export interface AcquisitionHttpReceipt {
  requestUrl: string; startedAt: string; finishedAt: string; dispatched: boolean;
  status: "ok" | "http_error" | "redirect" | "failed";
  httpStatus: number | null; headers: Record<string, string>;
  observedBytes: number; rawResponse: { contentBase64: string; sha256: string; byteLength: number; complete: boolean };
  error?: string;
  rateLimitRecovery?: { schemaVersion: typeof ARXIV_RATE_LIMIT_RECOVERY_VERSION; previousReceiptSha256: string;
    minimumWaitMs: number; waitedMs: number; waitSource: "retry_after_seconds" | "retry_after_date" | "default_backoff" };
}
export const acquisitionHash = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const hosts = new Set(["arxiv.org", "export.arxiv.org", "inspirehep.net"]);

function isArxivSourceEndpoint(value: string): boolean {
  try {
    const url = validateAcquisitionUrl(value);
    if (!["arxiv.org", "export.arxiv.org"].includes(url.hostname)) return false;
    if (/^\/(?:abs|src|pdf)\/[A-Za-z0-9./-]+$/.test(url.pathname)) return !url.search;
    return url.hostname === "export.arxiv.org" && url.pathname === "/api/query"
      && [...url.searchParams.keys()].sort().join() === "id_list,max_results"
      && !!url.searchParams.get("id_list") && url.searchParams.get("max_results") === "1";
  } catch { return false; }
}
function arxivRateLimitWait(response: AcquisitionHttpReceipt): { minimumWaitMs: number; waitSource: NonNullable<AcquisitionHttpReceipt["rateLimitRecovery"]>["waitSource"] } {
  const header = response.headers["retry-after"]?.trim();
  if (header && /^\d+$/.test(header)) return { minimumWaitMs: Math.max(ARXIV_MINIMUM_BACKOFF_MS,
    Number.isSafeInteger(Number(header)) && Number(header) <= Number.MAX_SAFE_INTEGER / 1000 ? Number(header) * 1000 : Infinity), waitSource: "retry_after_seconds" };
  // Reject numeric-looking invalid values instead of letting Date.parse interpret them as calendar dates.
  const until = header && /[A-Za-z]{3}/.test(header) ? Date.parse(header) : NaN;
  if (Number.isFinite(until)) return { minimumWaitMs: Math.max(ARXIV_MINIMUM_BACKOFF_MS,
    until - Date.parse(response.finishedAt)), waitSource: "retry_after_date" };
  return { minimumWaitMs: ARXIV_MINIMUM_BACKOFF_MS, waitSource: "default_backoff" };
}
function receiptHash(response: AcquisitionHttpReceipt): string {
  // Hash every original observation field in stable key order, including its exact retained failure bytes.
  const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
  return acquisitionHash(canonical(response));
}
/** Returns the original 429 indexes with a complete, same-endpoint, explicitly proven recovery.
 * Old observations without this additive proof never gain recovery semantics. */
export function validateArxivRateLimitRecoveries(observations: AcquisitionHttpReceipt[],
  operation?: { startedAt: string; limits: { totalMs: number; maxRequests: number } }): Set<number> {
  const recovered = new Set<number>(); let recoveries = 0;
  for (const [index, response] of observations.entries()) {
    const proof = response.rateLimitRecovery;
    if (proof === undefined) continue;
    const previous = observations[index - 1], wait = previous ? arxivRateLimitWait(previous) : null;
    if (++recoveries > 1 || !proof || Object.keys(proof).sort().join() !== "minimumWaitMs,previousReceiptSha256,schemaVersion,waitSource,waitedMs"
      || proof.schemaVersion !== ARXIV_RATE_LIMIT_RECOVERY_VERSION || !previous || previous.rateLimitRecovery !== undefined
      || previous.status !== "http_error" || previous.httpStatus !== 429 || !previous.dispatched || !previous.rawResponse.complete
      || !response.dispatched || !isArxivSourceEndpoint(previous.requestUrl) || response.requestUrl !== previous.requestUrl
      || proof.previousReceiptSha256 !== receiptHash(previous) || !wait || !Number.isSafeInteger(proof.minimumWaitMs)
      || proof.minimumWaitMs !== wait.minimumWaitMs || proof.waitSource !== wait.waitSource
      || !Number.isSafeInteger(proof.waitedMs) || proof.waitedMs < proof.minimumWaitMs
      || !Number.isFinite(Date.parse(response.startedAt)) || !Number.isFinite(Date.parse(previous.finishedAt))
      || Date.parse(response.startedAt) - Date.parse(previous.finishedAt) < proof.minimumWaitMs)
      throw new Error("Invalid arXiv rate-limit recovery proof or renewed operation recovery allowance.");
    if (operation && (!Number.isFinite(Date.parse(operation.startedAt)) || proof.waitedMs >= operation.limits.totalMs
      || Date.parse(response.startedAt) - Date.parse(operation.startedAt) >= operation.limits.totalMs
      || observations.filter(row => row.dispatched).length > operation.limits.maxRequests))
      throw new Error("ArXiv rate-limit recovery exceeded its original operation deadline or request allowance.");
    if (response.status === "ok" && response.rawResponse.complete && response.httpStatus !== null
      && response.httpStatus >= 200 && response.httpStatus < 300) recovered.add(index - 1);
  }
  return recovered;
}

/** Fail closed on non-global address classes, including mapped IPv6 and documentation ranges. */
export function isPublicAcquisitionAddress(address: string): boolean {
  if (address.includes("%")) return false;
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || a === 100 && b >= 64 && b <= 127
      || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && (b === 0 || b === 168)
      || a === 192 && b === 2 || a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)
      || a === 203 && b === 0 && c === 113);
  }
  if (isIP(address) !== 6) return false;
  const normalized = new URL(`https://[${address}]/`).hostname.slice(1, -1).toLowerCase();
  // Only native global-unicast space; mapped, local, multicast and transition addresses are excluded.
  return /^[23]/.test(normalized) && !normalized.startsWith("2001:db8:") && !normalized.startsWith("3fff:")
    && !/^2001:(?:0:|:)/.test(normalized) && !normalized.startsWith("2002:");
}
export function validateAcquisitionUrl(value: string): URL {
  const url = new URL(value);
  if (value.length > 8192 || url.protocol !== "https:" || !hosts.has(url.hostname) || url.username || url.password || url.port || url.hash)
    throw new Error("Acquisition requires an official HTTPS endpoint without credentials, ports or fragments.");
  return url;
}
async function pinnedHttps(url: URL, addresses: PublicAddress[], signal: AbortSignal): Promise<Response> {
  return new Promise((resolve, reject) => {
    const chosen = addresses[0];
    const req = httpsRequest(url, { method: "GET", signal, headers: { "User-Agent": "AutoPhysicist/4 literature-acquisition", Accept: "*/*", "Accept-Encoding": "identity" },
      // DNS is resolved and validated once; the socket cannot re-resolve to a private address.
      lookup: (_hostname, options, callback) => {
        if (typeof options === "object" && options.all) callback(null, [chosen]);
        else callback(null, chosen.address, chosen.family);
      } }, response => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(response.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      const status = response.statusCode ?? 500;
      const body = [204, 205, 304].includes(status) ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>;
      if (!body) response.resume();
      resolve(new Response(body, { status, headers }));
    });
    req.once("error", reject); req.end();
  });
}

/** One operation shares all caps, including failed requests and redirect hops. Ordinary GET never retries.
 * Explicit arXiv source GET may consume the operation's one bounded rate-limit recovery. */
export class BoundedAcquisitionClient {
  readonly limits: AcquisitionLimits;
  readonly transportMode: "live" | "injected_test";
  readonly startedAt: string;
  private readonly deadline: number;
  private readonly observations: AcquisitionHttpReceipt[] = [];
  private dispatched = 0;
  private observed = 0;
  private readonly recovery: { used: boolean };
  constructor(limits: Partial<AcquisitionLimits> = {}, private readonly dependencies: AcquisitionDependencies = {}) {
    if (Object.keys(limits).some(key => !Object.hasOwn(ACQUISITION_LIMITS, key))) throw new Error("Unknown acquisition limit.");
    this.limits = { ...ACQUISITION_LIMITS, ...limits };
    for (const key of Object.keys(ACQUISITION_LIMITS) as (keyof AcquisitionLimits)[]) {
      const min = key === "maxRedirects" ? 0 : 1;
      if (!Number.isSafeInteger(this.limits[key]) || this.limits[key] < min || this.limits[key] > ACQUISITION_LIMITS[key]) throw new Error(`Invalid acquisition limit: ${key}.`);
    }
    if (dependencies.transport && dependencies.transport.mode !== "injected_test") throw new Error("Injected transport must declare test mode.");
    if (dependencies.resolveHost && !dependencies.transport) throw new Error("Production DNS cannot be replaced independently of the test transport.");
    if (dependencies.clock && (!dependencies.transport || [dependencies.clock.now, dependencies.clock.monotonicNow, dependencies.clock.sleep].some(value => typeof value !== "function")))
      throw new Error("An acquisition test clock requires the explicitly injected test transport.");
    const scope = dependencies.arxivRateLimitRecoveryScope ?? createArxivRateLimitRecoveryScope();
    const recovery = arxivRecoveryScopes.get(scope);
    if (!recovery) throw new Error("ArXiv recovery requires an application-created operation scope.");
    this.recovery = recovery;
    this.transportMode = dependencies.transport ? "injected_test" : "live";
    this.startedAt = this.timestamp();
    this.deadline = this.monotonicNow() + this.limits.totalMs;
  }
  private monotonicNow() { return this.dependencies.clock?.monotonicNow() ?? performance.now(); }
  private timestamp() { return new Date(this.dependencies.clock?.now() ?? Date.now()).toISOString(); }
  snapshot() { return { transportMode: this.transportMode, liveRetrievalPerformed: this.transportMode === "live" && this.dispatched > 0,
    limits: { ...this.limits }, startedAt: this.startedAt, finishedAt: this.timestamp(), dispatchedRequests: this.dispatched,
    responseBytesObserved: this.observed, observations: structuredClone(this.observations) }; }
  isExpired() { return !!this.dependencies.signal?.aborted || this.monotonicNow() >= this.deadline; }
  get(requestUrl: string): Promise<AcquisitionHttpReceipt> { return this.getBounded(requestUrl, false); }
  getArxivSource(requestUrl: string): Promise<AcquisitionHttpReceipt> { return this.getBounded(requestUrl, true); }
  private async waitForRecovery(ms: number): Promise<void> {
    const abort = new AbortController();
    const cancel = () => abort.abort(new Error("arxiv_rate_limit_recovery_cancelled"));
    this.dependencies.signal?.addEventListener("abort", cancel, { once: true });
    if (this.dependencies.signal?.aborted) cancel();
    const timer = setTimeout(() => abort.abort(new Error("arxiv_rate_limit_recovery_deadline_exhausted")), Math.max(1, this.deadline - this.monotonicNow()));
    const sleep = this.dependencies.clock?.sleep.bind(this.dependencies.clock) ?? abortableSleep;
    try {
      const end = this.monotonicNow() + ms;
      while (this.monotonicNow() < end) {
        abort.signal.throwIfAborted();
        await sleep(end - this.monotonicNow(), abort.signal);
      }
      abort.signal.throwIfAborted();
    } finally { clearTimeout(timer); this.dependencies.signal?.removeEventListener("abort", cancel); }
  }
  private async getBounded(requestUrl: string, recoverArxiv: boolean): Promise<AcquisitionHttpReceipt> {
    let current = requestUrl, redirects = 0;
    let recoveryProof: AcquisitionHttpReceipt["rateLimitRecovery"];
    for (;;) {
      const observation: AcquisitionHttpReceipt = { requestUrl: current, startedAt: this.timestamp(), finishedAt: "", dispatched: false,
        status: "failed", httpStatus: null, headers: {}, observedBytes: 0,
        rawResponse: { contentBase64: "", sha256: acquisitionHash(""), byteLength: 0, complete: false } };
      this.observations.push(observation);
      const chunks: Buffer[] = []; let retained = 0; let response: Response | undefined;
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      const abort = new AbortController(); let timer: NodeJS.Timeout | undefined;
      let rejectAbort!: (error: Error) => void;
      const cancelled = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
      const cancel = () => { const error = new Error(this.dependencies.signal?.aborted ? "cancelled" : "deadline_exhausted"); abort.abort(error); rejectAbort(error); };
      const check = () => { if (abort.signal.aborted) throw abort.signal.reason; if (this.isExpired()) throw new Error("cancelled_or_deadline_exhausted"); };
      try {
        check();
        const url = validateAcquisitionUrl(current);
        if (recoverArxiv && !isArxivSourceEndpoint(current)) throw new Error("ArXiv recovery is limited to exact official source acquisition endpoints.");
        if (this.dispatched >= this.limits.maxRequests) throw new Error("request_budget_exhausted");
        if (this.observed >= this.limits.maxTotalBytes) throw new Error("byte_budget_exhausted");
        timer = setTimeout(cancel, Math.max(1, Math.min(this.limits.requestMs, this.deadline - this.monotonicNow())));
        this.dependencies.signal?.addEventListener("abort", cancel, { once: true });
        const operation = Promise.resolve().then(async () => {
          const addresses = this.dependencies.transport && !this.dependencies.resolveHost ? []
            : await (this.dependencies.resolveHost ?? (hostname => lookup(hostname, { all: true, verbatim: true })))(url.hostname);
          check();
          if ((!this.dependencies.transport || this.dependencies.resolveHost) && (!addresses.length || addresses.some(item => !isPublicAcquisitionAddress(item.address)))) throw new Error("non_public_dns_address");
          if (!this.dependencies.transport && isArxivHost(url.hostname)) {
            // An injected test clock requires an injected transport (constructor guard), so this branch always runs on performance.now().
            const slot = claimArxivDispatchSlot(this.monotonicNow());
            // A slot beyond the deadline can never end in a dispatch, so sleeping toward it would only burn the
            // remaining budget and let a timer that fires a few ms early dispatch before its own reserved slot.
            if (slot >= this.deadline) throw new Error("deadline_exhausted");
            const wait = Math.max(0, slot - this.monotonicNow());
            if (wait > 0) {
              await abortableSleep(wait, abort.signal);
              check();
              // Deliberate spacing is not transfer time: the per-request budget is re-armed for the actual request.
              clearTimeout(timer);
              timer = setTimeout(cancel, Math.max(1, Math.min(this.limits.requestMs, this.deadline - this.monotonicNow())));
            }
          }
          this.dispatched++; observation.dispatched = true;
          if (recoveryProof) { observation.rateLimitRecovery = recoveryProof; recoveryProof = undefined; }
          response = this.dependencies.transport ? await this.dependencies.transport.send(url.href, { method: "GET", redirect: "manual", signal: abort.signal })
            : await pinnedHttps(url, addresses, abort.signal);
          if (abort.signal.aborted) { void response.body?.cancel().catch(() => undefined); check(); }
          if (response.redirected) throw new Error("automatic_redirect_not_allowed");
          observation.httpStatus = response.status;
          for (const key of ["content-type", "content-length", "content-encoding", "location", "etag", "last-modified", "retry-after"]) {
            const value = response.headers.get(key); if (value !== null) observation.headers[key] = value;
          }
          const available = Math.min(this.limits.maxResponseBytes, this.limits.maxTotalBytes - this.observed);
          const declared = response.headers.get("content-length");
          if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > available)) throw new Error("payload_too_large_or_invalid_length");
          if (response.headers.get("content-encoding") && response.headers.get("content-encoding") !== "identity") throw new Error("unsupported_http_content_encoding");
          reader = response.body?.getReader();
          while (reader) {
            check(); const next = await reader.read(); check(); if (next.done) break;
            this.observed += next.value.byteLength; observation.observedBytes += next.value.byteLength;
            const keep = Math.max(0, Math.min(next.value.byteLength, available - retained));
            if (keep) { chunks.push(Buffer.from(next.value.subarray(0, keep))); retained += keep; }
            if (observation.observedBytes > available) throw new Error("payload_too_large");
          }
          observation.rawResponse.complete = true;
          observation.status = response.status >= 300 && response.status < 400 ? "redirect" : response.ok ? "ok" : "http_error";
        });
        await Promise.race([operation, cancelled]);
      } catch (error) {
        observation.status = "failed"; observation.error = error instanceof Error ? error.message : "acquisition_failed";
        abort.abort();
      } finally {
        if (timer) clearTimeout(timer); this.dependencies.signal?.removeEventListener("abort", cancel);
        if (reader) void reader.cancel().catch(() => undefined); else if (response) void response.body?.cancel().catch(() => undefined);
        const bytes = Buffer.concat(chunks); observation.rawResponse = { ...observation.rawResponse, contentBase64: bytes.toString("base64"), sha256: acquisitionHash(bytes), byteLength: bytes.length };
        observation.finishedAt = this.timestamp();
      }
      if (recoverArxiv && observation.status === "http_error" && observation.httpStatus === 429 && observation.rawResponse.complete) {
        if (this.recovery.used) { observation.error = "arxiv_rate_limit_recovery_exhausted; acquisition deferred"; return structuredClone(observation); }
        const wait = arxivRateLimitWait(observation);
        if (this.isExpired() || wait.minimumWaitMs >= this.deadline - this.monotonicNow()
          || this.dispatched >= this.limits.maxRequests || this.observed >= this.limits.maxTotalBytes) {
          observation.error = "arxiv_rate_limit_recovery_deferred: Retry-After/backoff does not fit the remaining original time/request/byte allowance";
          return structuredClone(observation);
        }
        this.recovery.used = true;
        const before = this.monotonicNow();
        try { await this.waitForRecovery(wait.minimumWaitMs); }
        catch (error) { observation.error = error instanceof Error ? error.message : "arxiv_rate_limit_recovery_cancelled"; return structuredClone(observation); }
        if (this.isExpired()) { observation.error = "arxiv_rate_limit_recovery_deadline_exhausted; acquisition deferred"; return structuredClone(observation); }
        recoveryProof = { schemaVersion: ARXIV_RATE_LIMIT_RECOVERY_VERSION, previousReceiptSha256: receiptHash(observation),
          ...wait, waitedMs: Math.floor(this.monotonicNow() - before) };
        continue; // The exact same endpoint, with the same operation's counters and deadline.
      }
      if (observation.status !== "redirect") return structuredClone(observation);
      try {
        if (redirects >= this.limits.maxRedirects) throw new Error("redirect_budget_exhausted");
        if (!observation.headers.location) throw new Error("redirect_missing_location");
        current = validateAcquisitionUrl(new URL(observation.headers.location, current).href).href;
        redirects++;
      } catch (error) { observation.status = "failed"; observation.error = (error as Error).message; return structuredClone(observation); }
    }
  }
}
