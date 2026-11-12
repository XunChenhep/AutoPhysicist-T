import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export const V4_RETRIEVAL_RECEIPT_SCHEMA = "autophysicist-v4-retrieval-receipt-v1";
const SHA256 = /^[a-f0-9]{64}$/;
const DISABLED_LIMITATION = "No live retrieval was performed. Empty candidates are not a verified zero-hit search or novelty evidence.";

/** The only receipt admitted by the 3B-1 Source bridge. It records no execution, not zero hits. */
export interface V4DisabledRetrievalReceipt {
  schemaVersion: typeof V4_RETRIEVAL_RECEIPT_SCHEMA;
  mode: "no_live_retrieval";
  sourceScopeSha256: string;
  provenance: "retrieval_disabled_no_execution";
  liveRetrievalPerformed: false;
  queries: [];
  candidates: [];
  fullTextAccesses: [];
  limitations: [typeof DISABLED_LIMITATION];
}

export function createDisabledRetrievalReceipt(sourceScopeSha256: string): V4DisabledRetrievalReceipt {
  if (typeof sourceScopeSha256 !== "string" || !SHA256.test(sourceScopeSha256)) throw new Error("A lowercase SHA-256 of the exact supplied Source scope is required.");
  return {
    schemaVersion: V4_RETRIEVAL_RECEIPT_SCHEMA,
    mode: "no_live_retrieval",
    sourceScopeSha256,
    provenance: "retrieval_disabled_no_execution",
    liveRetrievalPerformed: false,
    queries: [],
    candidates: [],
    fullTextAccesses: [],
    limitations: [DISABLED_LIMITATION],
  };
}

/** Fail closed: live receipts and offline adapter-test reports are not Source scientific inputs. */
export function validateRetrievalReceipt(value: unknown, expectedScopeSha256: string): string[] {
  if (typeof expectedScopeSha256 !== "string" || !SHA256.test(expectedScopeSha256)) return ["The expected Source scope SHA-256 is invalid."];
  return isDeepStrictEqual(value, createDisabledRetrievalReceipt(expectedScopeSha256))
    ? []
    : ["This bridge requires the exact source-bound no_live_retrieval receipt; missing, extra, altered, zero-hit, and adapter-test fields are not accepted."];
}

const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

export interface V4RetrievalQuery {
  queryId: string;
  requestId: string;
  provider: string;
  query: string;
  requestUrl: string;
}

export interface V4RetrievalLimits {
  maxQueries: number;
  maxRequests: number;
  maxResponseBytes: number;
  maxTotalBytes: number;
  requestMs: number;
  totalMs: number;
}

/** A test ceiling, not an adopted live task budget or measured provider capability. */
export const V4_OFFLINE_RETRIEVAL_CEILINGS: Readonly<V4RetrievalLimits> = Object.freeze({
  maxQueries: 32, maxRequests: 32, maxResponseBytes: 2 * 1024 * 1024,
  maxTotalBytes: 8 * 1024 * 1024, requestMs: 30_000, totalMs: 120_000,
});

export interface V4RetrievalCandidate {
  providerRecordId: string;
  title: string;
  abstract: string | null;
  version: string | null;
  url: string;
}

export interface V4ParsedRetrievalMetadata {
  rawHitCount: number;
  invalidHitIndexes: number[];
  totalAvailable: number | null;
  candidates: V4RetrievalCandidate[];
}

/** Owned synchronous parser code only; never executable code supplied in a source or API response. */
export interface V4RetrievalParser {
  version: string;
  parse(bytes: Uint8Array): V4ParsedRetrievalMetadata;
}

/** There is deliberately no default fetch, official endpoint, hidden retry or fallback. */
export interface V4OfflineRetrievalTransport {
  mode: "offline_adapter_test";
  send(query: Readonly<V4RetrievalQuery>, options: { signal: AbortSignal; method: "GET"; redirect: "error" }): Promise<Response>;
}

export type V4RetrievalAttemptStatus = "hits" | "zero_hits" | "partial_invalid_records" | "invalid_schema"
  | "http_error" | "transport_error" | "timeout" | "cancelled" | "payload_too_large" | "request_budget_exhausted"
  | "byte_budget_exhausted" | "deadline_exhausted";

export interface V4RetrievalObservation extends V4RetrievalQuery {
  dispatched: boolean;
  status: V4RetrievalAttemptStatus;
  startedAtMs: number;
  finishedAtMs: number;
  httpStatus?: number;
  responseHeaders?: Record<string, string>;
  responseBytesObserved: number;
  rawResponse: { encoding: "base64"; data: string; sha256: string; byteLength: number; complete: boolean };
  rawHitCount: number | null;
  invalidHitIndexes: number[];
  totalAvailable: number | null;
  candidates: V4RetrievalCandidate[];
  error?: string;
}

/** Not admitted by validateRetrievalReceipt: this is an offline test result, never live search evidence. */
export interface V4OfflineRetrievalReport {
  schemaVersion: "autophysicist-v4-retrieval-adapter-test-v1";
  mode: "offline_adapter_test";
  liveRetrievalPerformed: false;
  sourceScopeSha256: string;
  planSha256: string;
  parserVersion: string;
  policyVersion: "offline-bounded-single-response-v1";
  limits: V4RetrievalLimits;
  startedAtMs: number;
  finishedAtMs: number;
  dispatchedRequests: number;
  responseBytesObserved: number;
  retainedBytes: number;
  observations: V4RetrievalObservation[];
  limitations: string[];
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
}

function validCandidate(value: unknown): value is V4RetrievalCandidate {
  return record(value) && exactKeys(value, ["providerRecordId", "title", "abstract", "version", "url"])
    && typeof value.providerRecordId === "string" && value.providerRecordId.trim().length > 0
    && typeof value.title === "string" && value.title.trim().length > 0
    && (value.abstract === null || typeof value.abstract === "string")
    && (value.version === null || typeof value.version === "string" && value.version.trim().length > 0)
    && typeof value.url === "string" && value.url.trim().length > 0;
}

function validateParsed(value: unknown): asserts value is V4ParsedRetrievalMetadata {
  if (!record(value) || !exactKeys(value, ["rawHitCount", "invalidHitIndexes", "totalAvailable", "candidates"])
    || !Number.isSafeInteger(value.rawHitCount) || Number(value.rawHitCount) < 0
    || !Array.isArray(value.invalidHitIndexes) || !Array.isArray(value.candidates)
    || !value.candidates.every(validCandidate)
    || value.rawHitCount !== value.invalidHitIndexes.length + value.candidates.length
    || new Set(value.invalidHitIndexes).size !== value.invalidHitIndexes.length
    || !value.invalidHitIndexes.every(index => Number.isSafeInteger(index) && index >= 0 && index < Number(value.rawHitCount))
    || !(value.totalAvailable === null || Number.isSafeInteger(value.totalAvailable) && Number(value.totalAvailable) >= Number(value.rawHitCount))
    || value.rawHitCount === 0 && value.totalAvailable !== null && value.totalAvailable !== 0) {
    throw new Error("The parser did not return a recognized, internally consistent metadata observation.");
  }
}

/** Explicit fixture grammar only. No official arXiv/INSPIRE parser is admitted in 3B-1. */
export const V4_OFFLINE_METADATA_PARSER: V4RetrievalParser = Object.freeze({
  version: "v4-offline-metadata-fixture-parser-v1",
  parse(bytes: Uint8Array): V4ParsedRetrievalMetadata {
    const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!record(payload) || !exactKeys(payload, ["schemaVersion", "hits", "totalAvailable"])
      || payload.schemaVersion !== "v4-offline-metadata-fixture-v1" || !Array.isArray(payload.hits)) {
      throw new Error("Response is not a v4 offline metadata fixture; it is not a verified zero-hit result.");
    }
    const candidates: V4RetrievalCandidate[] = [];
    const invalidHitIndexes: number[] = [];
    payload.hits.forEach((hit, index) => {
      if (validCandidate(hit)) candidates.push(structuredClone(hit));
      else invalidHitIndexes.push(index);
    });
    const parsed = { rawHitCount: payload.hits.length, invalidHitIndexes, totalAvailable: payload.totalAvailable, candidates };
    validateParsed(parsed);
    return parsed;
  },
});

function validateRunInput(queries: readonly V4RetrievalQuery[], limits: V4RetrievalLimits): void {
  if (!record(limits) || !exactKeys(limits, Object.keys(V4_OFFLINE_RETRIEVAL_CEILINGS))) throw new Error("All six explicit offline retrieval limits are required.");
  for (const key of Object.keys(V4_OFFLINE_RETRIEVAL_CEILINGS) as Array<keyof V4RetrievalLimits>) {
    if (!Number.isSafeInteger(limits[key]) || limits[key] < 1 || limits[key] > V4_OFFLINE_RETRIEVAL_CEILINGS[key]) throw new Error(`Invalid offline retrieval limit: ${key}.`);
  }
  if (!Array.isArray(queries) || !queries.length || queries.length > limits.maxQueries) throw new Error("Provide a nonempty bounded exact query plan; it is not silently truncated.");
  const queryIds = new Set<string>();
  const requestIds = new Set<string>();
  const validId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
  for (const query of queries) {
    if (!record(query) || !exactKeys(query, ["queryId", "requestId", "provider", "query", "requestUrl"])
      || !validId(query.queryId) || !validId(query.requestId) || !validId(query.provider)
      || typeof query.query !== "string" || !query.query.trim() || query.query.length > 8192
      || typeof query.requestUrl !== "string" || query.requestUrl.length > 8192
      || queryIds.has(query.queryId) || requestIds.has(query.requestId)) throw new Error("Invalid or duplicated query/request identity; nothing was dispatched.");
    const url = new URL(query.requestUrl);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".invalid") || url.username || url.password || url.port || url.hash)
      throw new Error("The offline adapter port only accepts HTTPS .invalid fixture endpoints, without credentials, ports or fragments.");
    queryIds.add(query.queryId); requestIds.add(query.requestId);
  }
}

/**
 * Offline port contract test only. No persistence or live task recovery is provided here.
 * The received chunk can cross a byte limit; that observed overshoot is reported, never hidden.
 * Retained raw bytes remain capped, the oversized response is cancelled, and a prefix is never hashed as a complete response.
 */
export async function runBoundedRetrieval(options: {
  mode: "offline_adapter_test";
  sourceScopeSha256: string;
  queries: readonly V4RetrievalQuery[];
  limits: V4RetrievalLimits;
  transport: V4OfflineRetrievalTransport;
  parser: V4RetrievalParser;
  signal?: AbortSignal;
  now?: () => number;
}): Promise<V4OfflineRetrievalReport> {
  if (options.mode !== "offline_adapter_test" || options.transport?.mode !== "offline_adapter_test" || typeof options.transport.send !== "function")
    throw new Error("Only an explicitly injected offline adapter-test transport is supported.");
  createDisabledRetrievalReceipt(options.sourceScopeSha256);
  validateRunInput(options.queries, options.limits);
  if (!options.parser?.version || typeof options.parser.parse !== "function") throw new Error("An explicit owned parser and parser version are required.");
  const queries = structuredClone(options.queries);
  const limits = structuredClone(options.limits);
  const now = options.now ?? Date.now;
  const startedAtMs = now();
  if (!Number.isSafeInteger(startedAtMs) || startedAtMs < 0 || !Number.isSafeInteger(startedAtMs + limits.totalMs)) throw new Error("Invalid retrieval clock.");
  const deadline = startedAtMs + limits.totalMs;
  // A frozen injected clock must not remove the wall-clock bound on an ignored/slow body.
  const wallDeadline = performance.now() + limits.totalMs;
  const report: V4OfflineRetrievalReport = {
    schemaVersion: "autophysicist-v4-retrieval-adapter-test-v1", mode: "offline_adapter_test", liveRetrievalPerformed: false,
    sourceScopeSha256: options.sourceScopeSha256, planSha256: sha256(JSON.stringify(queries)), parserVersion: options.parser.version,
    policyVersion: "offline-bounded-single-response-v1", limits, startedAtMs, finishedAtMs: startedAtMs,
    dispatchedRequests: 0, responseBytesObserved: 0, retainedBytes: 0, observations: [],
    limitations: [
      "Offline injected transport/parser test only; no live retrieval, official provider parsing, full-text access, novelty assessment or scientific acceptance occurred.",
      "Single-response observations are bounded, not exhaustive. Missing totals and unreturned records remain unknown.",
      "No durable task budget, cross-run idempotency or restart recovery is implemented by this test port. Re-running it creates another independent test.",
      "Byte limits cap retained decoded body bytes. An oversized received chunk is counted honestly, then cancelled; wire/compressed byte usage is not measured.",
    ],
  };
  let lastClock = startedAtMs;
  let totalDeadlineExpired = false;
  const checkedNow = () => {
    const value = now();
    if (!Number.isSafeInteger(value) || value < lastClock) throw new Error("The retrieval clock moved backwards or became invalid.");
    lastClock = value;
    return value;
  };
  for (const query of queries) {
    const observation: V4RetrievalObservation = {
      ...query, dispatched: false, status: "deadline_exhausted", startedAtMs: checkedNow(), finishedAtMs: lastClock,
      responseBytesObserved: 0, rawResponse: { encoding: "base64", data: "", sha256: sha256(""), byteLength: 0, complete: false },
      rawHitCount: null, invalidHitIndexes: [], totalAvailable: null, candidates: [],
    };
    report.observations.push(observation);
    if (options.signal?.aborted) { observation.status = "cancelled"; continue; }
    if (totalDeadlineExpired || observation.startedAtMs >= deadline || performance.now() >= wallDeadline) continue;
    if (report.dispatchedRequests >= limits.maxRequests) { observation.status = "request_budget_exhausted"; continue; }
    if (report.responseBytesObserved >= limits.maxTotalBytes) { observation.status = "byte_budget_exhausted"; continue; }
    const controller = new AbortController();
    const requestDeadline = Math.min(deadline, observation.startedAtMs + limits.requestMs);
    const requestWallDeadline = Math.min(wallDeadline, performance.now() + limits.requestMs);
    const chunks: Buffer[] = [];
    let retainedBytes = 0;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let timer: NodeJS.Timeout | undefined;
    let rejectAbort!: (reason: Error) => void;
    const abortPromise = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
    const abort = (reason: Error) => { controller.abort(reason); rejectAbort(reason); };
    const parentAbort = () => abort(new Error("Retrieval was cancelled."));
    options.signal?.addEventListener("abort", parentAbort, { once: true });
    const ensureDeadline = () => {
      if (controller.signal.aborted) throw controller.signal.reason;
      if (checkedNow() >= requestDeadline || performance.now() >= requestWallDeadline) { abort(new Error("Retrieval deadline expired.")); throw controller.signal.reason; }
    };
    try {
      timer = setTimeout(() => {
        if (requestDeadline === deadline || requestWallDeadline === wallDeadline) totalDeadlineExpired = true;
        abort(new Error("Retrieval deadline expired."));
      }, Math.max(1, Math.ceil(Math.min(requestDeadline - checkedNow(), requestWallDeadline - performance.now()))));
      // Attach the race before dispatch so a transport ignoring AbortSignal still cannot hold this function open.
      const operation = Promise.resolve().then(async () => {
        ensureDeadline();
        if (options.signal?.aborted) { parentAbort(); throw controller.signal.reason; }
        observation.dispatched = true;
        report.dispatchedRequests++;
        const response = await options.transport.send(Object.freeze(structuredClone(query)), { signal: controller.signal, method: "GET", redirect: "error" });
        try { ensureDeadline(); }
        catch (error) {
          if (response instanceof Response) void response.body?.cancel().catch(() => undefined);
          throw error;
        }
        if (!(response instanceof Response) || response.redirected) {
          if (response instanceof Response) void response.body?.cancel().catch(() => undefined);
          throw new Error("The injected port returned an invalid or redirected Response.");
        }
        observation.httpStatus = response.status;
        observation.responseHeaders = Object.fromEntries(["content-type", "content-length", "retry-after", "etag", "last-modified"]
          .flatMap(key => response.headers.has(key) ? [[key, response.headers.get(key)!]] : []));
        const availableBytes = Math.min(limits.maxResponseBytes, limits.maxTotalBytes - report.responseBytesObserved);
        const declared = response.headers.get("content-length");
        if (declared !== null && /^\d+$/.test(declared) && Number(declared) > availableBytes) {
          observation.status = "payload_too_large";
          void response.body?.cancel().catch(() => undefined);
          return;
        }
        reader = response.body?.getReader();
        while (reader) {
          ensureDeadline();
          const next = await reader.read();
          ensureDeadline();
          if (next.done) break;
          observation.responseBytesObserved += next.value.byteLength;
          report.responseBytesObserved += next.value.byteLength;
          const keep = Math.min(next.value.byteLength, availableBytes - retainedBytes);
          if (keep > 0) { chunks.push(Buffer.from(next.value.subarray(0, keep))); retainedBytes += keep; }
          if (observation.responseBytesObserved > availableBytes) {
            observation.status = "payload_too_large";
            void reader.cancel().catch(() => undefined);
            return;
          }
        }
        observation.rawResponse.complete = true;
        if (!response.ok) { observation.status = "http_error"; return; }
        try {
          const parsed = options.parser.parse(Buffer.concat(chunks));
          validateParsed(parsed);
          ensureDeadline();
          observation.rawHitCount = parsed.rawHitCount;
          observation.invalidHitIndexes = [...parsed.invalidHitIndexes];
          observation.totalAvailable = parsed.totalAvailable;
          observation.candidates = structuredClone(parsed.candidates);
          observation.status = parsed.invalidHitIndexes.length
            ? parsed.candidates.length ? "partial_invalid_records" : "invalid_schema"
            : parsed.rawHitCount > 0 ? "hits" : "zero_hits";
        } catch (error) {
          ensureDeadline();
          observation.status = "invalid_schema";
          observation.error = error instanceof Error ? error.message : String(error);
        }
      });
      await Promise.race([operation, abortPromise]);
    } catch (error) {
      observation.status = options.signal?.aborted ? "cancelled" : controller.signal.aborted ? "timeout" : "transport_error";
      observation.error = error instanceof Error ? error.message : String(error);
      observation.candidates = [];
      observation.rawHitCount = null;
      observation.invalidHitIndexes = [];
      observation.totalAvailable = null;
    } finally {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener("abort", parentAbort);
      if (reader) { void reader.cancel().catch(() => undefined); }
      const bytes = Buffer.concat(chunks);
      observation.rawResponse = { encoding: "base64", data: bytes.toString("base64"), sha256: sha256(bytes), byteLength: bytes.byteLength, complete: observation.rawResponse.complete };
      report.retainedBytes += bytes.byteLength;
      observation.finishedAtMs = checkedNow();
    }
  }
  report.finishedAtMs = checkedNow();
  return report;
}
