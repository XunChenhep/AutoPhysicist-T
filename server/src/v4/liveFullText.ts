import { isDeepStrictEqual } from "node:util";
import { BoundedAcquisitionClient, acquisitionHash, createArxivRateLimitRecoveryScope, validateArxivRateLimitRecoveries, type AcquisitionDependencies, type AcquisitionLimits } from "./acquisitionHttp.js";
import { parseAcquisitionArxivId } from "./acquisitionMetadata.js";
import { parseAcquisitionDoi, validateDoiAcquisitionProof } from "./doiSourceIdentity.js";
import { arxivMetadataUrl, arxivAbstractUrl, arxivAcquisitionDeferred, canFallbackArxivMetadata, validateArxivVersionProof } from "./arxivVersionResolution.js";
import { acquireArxivSource, acquireDoiSource, type SourceAcquisitionReceipt } from "./sourceAcquisition.js";
import { buildAcquiredSourcePackage, defaultSourcePackagePdfExtractor, readSourcePackageSeed, type SourcePackagePdfExtractor, type SourcePackageSeed } from "./sourcePackage.js";
import type { V4WorkspaceToolQuery } from "./types.js";
import { FULL_TEXT_CACHE_SCHEMA, FullTextCacheIneligibleError, fullTextCacheHash, readFullTextCache, writeFullTextCache,
  type FullTextCacheEntry, type FullTextCacheOptions, type FullTextCacheProvenance } from "./fullTextCache.js";

/** One operation, not a renewable session allowance. Smaller limits may be supplied, never larger ones.
 * The 24 MiB complete-result cap leaves room beneath the existing 32 MiB engine-observed evidence ceiling;
 * it does not change the operator-upload ceiling, session limits, model context or frozen task budgets. */
export const LEGACY_FULL_TEXT_LIMITS = Object.freeze({ maxQueries: 6, maxRequests: 16, maxResponseBytes: 4 * 1024 * 1024,
  maxTotalBytes: 8 * 1024 * 1024, requestMs: 30_000, totalMs: 120_000, maxRedirects: 3,
  maxDocumentTextBytes: 512 * 1024, maxTextBytes: 2 * 1024 * 1024, maxResultBytes: 24 * 1024 * 1024 });
export const LIVE_FULL_TEXT_LIMITS = Object.freeze({ ...LEGACY_FULL_TEXT_LIMITS,
  maxResponseBytes: 8 * 1024 * 1024, maxTotalBytes: 16 * 1024 * 1024 });
export interface LiveFullTextQuery { id: string; provider: "arxiv" | "inspire"; query: string }
export interface LiveFullTextInput { sourceScopeSha256: string; queries: V4WorkspaceToolQuery[]; limits?: Partial<AcquisitionLimits> }
export interface LiveFullTextDependencies extends AcquisitionDependencies { pdfExtractor?: SourcePackagePdfExtractor; fullTextCache?: FullTextCacheOptions }
export interface FullTextObservation {
  queryId: string; requestedId: string; resolvedId: string | null; observedAt: string;
  status: "acquired" | "unavailable" | "preparation_failed" | "not_dispatched";
  acquisitionReceipt: SourceAcquisitionReceipt | null; representation: "tex" | "pdf" | null;
  sourcePackageSha256: string | null; decodedTextBytes: number; issues: string[]; limitations: string[];
  cacheProvenance?: FullTextCacheProvenance;
}
export interface AcquiredFullTextRecord extends Record<string, unknown> {
  schemaVersion: "v4-program-evidence-record-v1"; category: "literature_document"; accessLevel: "full_text";
  title: string; sourceUrl: string; sourceIdentity: string; observedAt: string; query: string; provider: "arxiv" | "inspire";
  fileName: string; mediaType: "application/json"; contentBase64: string; text: string;
  rawSha256: string; rawBytes: number; textSha256: string; textBytes: number;
  acquisition: "program_observed" | "injected_test_not_live" | "program_cached"; liveRetrievalByApplication: boolean;
  cacheProvenance?: FullTextCacheProvenance;
  representation: "tex" | "pdf"; sourcePackage: Omit<SourcePackageSeed, "acquisitionReceipt">;
  receiptBinding: { planSha256: string; sourceScopeSha256: string; queryId: string; requestedId: string; resolvedId: string;
    responseSha256: string; sourceResponseLocator: string; sourcePackageSha256: string };
  limitations: string[];
}
export interface LiveFullTextResult {
  receipt: { schemaVersion: "v4-live-full-text-receipt-v1" | "v4-live-full-text-receipt-v2"; sourceScopeSha256: string; planSha256: string;
    queries: LiveFullTextQuery[]; limits: typeof LIVE_FULL_TEXT_LIMITS; acquisitionLimits: AcquisitionLimits;
    startedAt: string; finishedAt: string; transportMode: "live" | "injected_test"; liveRetrievalPerformed: boolean;
    dispatchedRequests: number; responseBytesObserved: number; admittedTextBytes: number;
    observations: FullTextObservation[]; limitations: string[] };
  evidenceRecords: AcquiredFullTextRecord[];
}
const trusted = new WeakMap<object, LiveFullTextResult>();
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const baseLimitations = [
  "Exact requested arXiv identities only; unversioned identities require a recorded metadata resolution. No search, relevance ranking, paid model call or external write is performed.",
  "Full-text access means the complete admitted textual representation, not scientific reading, visual inspection, novelty, numerical validation or support for a claim. No TeX, macros or downloaded programs are executed.",
  "The reading projection contains all primary file texts with explicit JSON filename boundaries. Original file bytes, extraction details and inventory remain in sourcePackage; original HTTP archive/PDF bytes and failures remain in acquisitionReceipt. Projection bytes are not original archive/PDF bytes.",
  "Supporting files remain inventory-only, not read paper content. Binary archive members remain in the exact archive and inventory, not visually read figures. PDF text preserves all physical pages but is not equation-fidelity verification or OCR.",
  "Network, decoded-text and result-size caps span this operation. Storage headroom can tighten a source sub-operation before dispatch. An unavailable or oversize representation is not truncated into a successful full-text record; the orchestrator owns persistent task budgets.",
];

function validateInput(input: LiveFullTextInput): { plan: LiveFullTextQuery[]; limits: AcquisitionLimits } {
  if (!plain(input) || Object.keys(input).some(key => !["sourceScopeSha256", "queries", "limits"].includes(key))
    || !sha(input.sourceScopeSha256) || !Array.isArray(input.queries) || !input.queries.length || input.queries.length > LIVE_FULL_TEXT_LIMITS.maxQueries)
    throw new Error("Provide a source-bound full-text plan with one through six exact arXiv identities.");
  const ids = new Set<string>(), sources = new Set<string>();
  for (const query of input.queries) {
    if (!plain(query) || Object.keys(query).sort().join() !== "id,provider,query" || !["arxiv", "inspire"].includes(String(query.provider))
      || typeof query.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,80}$/.test(query.id) || ids.has(query.id)
      || typeof query.query !== "string") throw new Error("Full-text queries require unique IDs and canonical arXiv identifiers, never URLs, search expressions or maxResults.");
    const identity = query.provider === "inspire" ? { id: parseAcquisitionDoi(query.query), baseId: parseAcquisitionDoi(query.query) } : parseAcquisitionArxivId(query.query);
    const key = `${query.provider}:${identity.baseId.toLowerCase()}`;
    if (identity.id !== query.query || sources.has(key)) throw new Error("Full-text identities must be distinct canonical source IDs; no guessed versions or duplicate papers.");
    ids.add(query.id); sources.add(key);
  }
  const { maxRequests, maxResponseBytes, maxTotalBytes, requestMs, totalMs, maxRedirects } = LIVE_FULL_TEXT_LIMITS;
  const defaults = { maxRequests, maxResponseBytes, maxTotalBytes, requestMs, totalMs, maxRedirects };
  if (input.limits !== undefined && !plain(input.limits)) throw new Error("Full-text limits must be an explicit object.");
  const limits = { ...defaults, ...input.limits };
  for (const key of Object.keys(limits) as (keyof AcquisitionLimits)[])
    if (!(key in defaults) || !Number.isSafeInteger(limits[key]) || limits[key] < (key === "maxRedirects" ? 0 : 1) || limits[key] > defaults[key])
      throw new Error(`Full-text operation limit cannot be raised or malformed: ${key}.`);
  return { plan: structuredClone(input.queries) as LiveFullTextQuery[], limits };
}

/** JSON claims cannot mint a capability to have performed application retrieval. */
export function assertTrustedLiveFullTextResult(result: unknown): asserts result is LiveFullTextResult {
  if (!result || typeof result !== "object" || !isDeepStrictEqual(result, trusted.get(result))) throw new Error("A fresh unmodified application full-text result is required.");
}

function validateAcquisitionBytes(receipt: SourceAcquisitionReceipt): void {
  const http = receipt.http;
  if (receipt.schemaVersion !== "v4-source-acquisition-receipt-v1" || !["acquired", "unavailable"].includes(receipt.status)
    || !["live", "injected_test"].includes(http.transportMode) || !Array.isArray(http.observations)
    || http.dispatchedRequests !== http.observations.filter(item => item.dispatched).length
    || http.responseBytesObserved !== http.observations.reduce((sum, item) => sum + item.observedBytes, 0)
    || http.liveRetrievalPerformed !== (http.transportMode === "live" && http.dispatchedRequests > 0)) throw new Error("Full-text HTTP accounting changed.");
  validateArxivRateLimitRecoveries(http.observations, http);
  for (const response of http.observations) {
    const raw = Buffer.from(response.rawResponse.contentBase64, "base64");
    if (raw.toString("base64") !== response.rawResponse.contentBase64 || raw.length !== response.rawResponse.byteLength
      || acquisitionHash(raw) !== response.rawResponse.sha256 || !Number.isSafeInteger(response.observedBytes) || response.observedBytes < raw.length
      || typeof response.rawResponse.complete !== "boolean" || typeof response.dispatched !== "boolean"
      || !response.dispatched && (raw.length > 0 || response.observedBytes > 0 || response.rawResponse.complete)
      || response.status === "ok" && (!response.dispatched || !response.rawResponse.complete || response.httpStatus === null || response.httpStatus < 200 || response.httpStatus >= 300))
      throw new Error("Full-text retained HTTP bytes changed.");
  }
}

function validateAcquisition(query: LiveFullTextQuery, receipt: SourceAcquisitionReceipt): void {
  if (receipt.schemaVersion !== "v4-source-acquisition-receipt-v1" || receipt.requestedId !== query.query)
    throw new Error("Source acquisition lost its requested exact identity.");
  if (query.provider === "inspire") {
    if (receipt.provider !== "inspire") throw new Error("DOI acquisition requires its explicit INSPIRE identity branch.");
    validateAcquisitionBytes(receipt); validateDoiAcquisitionProof(receipt); return;
  }
  if (receipt.provider !== undefined) throw new Error("An arXiv acquisition cannot be reinterpreted as a DOI receipt.");
  validateArxivRateLimitRecoveries(receipt.http.observations);
  if (receipt.status === "acquired" && receipt.http.observations.some(response => response.httpStatus === 429) && arxivAcquisitionDeferred(receipt.http.observations))
    throw new Error("Acquired full text cannot bypass an unresolved arXiv rate limit.");
  const requested = parseAcquisitionArxivId(query.query);
  if (receipt.resolvedId) {
    const resolved = parseAcquisitionArxivId(receipt.resolvedId);
    if (!resolved.version || requested.baseId.toLowerCase() !== resolved.baseId.toLowerCase()
      || requested.version && requested.id !== resolved.id) throw new Error("Acquired source does not match the requested identity/version.");
  }
  validateAcquisitionBytes(receipt);
  const http = receipt.http;
  const metadataUrl = arxivMetadataUrl(requested.id);
  for (const response of http.observations) {
    if ([metadataUrl, arxivAbstractUrl(requested.id)].includes(response.requestUrl) && !requested.version) continue;
    const url = new URL(response.requestUrl);
    if (!["https://arxiv.org", "https://export.arxiv.org"].includes(url.origin) || url.search || url.hash || url.username || url.password
      || !receipt.resolvedId || !["/src/", "/pdf/"].some(prefix => url.pathname === `${prefix}${receipt.resolvedId}`))
      throw new Error("A source redirect changed the exact paper identity or representation endpoint; it is not admitted as requested full text.");
  }
  if (!requested.version && receipt.resolvedId) {
    validateArxivVersionProof(requested.id, receipt.resolvedId, http.observations);
  }
}

function makeRecord(result: LiveFullTextResult, query: LiveFullTextQuery, observation: FullTextObservation,
  seed: SourcePackageSeed): AcquiredFullTextRecord {
  const acquisition = observation.acquisitionReceipt!;
  const { acquisitionReceipt: _receipt, ...sourcePackage } = seed; void _receipt;
  const doi = query.provider === "inspire" ? parseAcquisitionDoi(acquisition.resolvedId!) : null;
  const identity = doi ? { id: doi, baseId: doi, version: undefined } : parseAcquisitionArxivId(acquisition.resolvedId!);
  if (!isDeepStrictEqual(seed.claimedIdentity, doi ? { doi } : { arxivId: identity.baseId, version: identity.version })
    || seed.files.some(file => !isDeepStrictEqual(file.claimedIdentity, seed.claimedIdentity))) throw new Error("Prepared source file identities do not match the acquired exact version.");
  const primary = seed.files.filter(file => file.role === "source");
  if (!primary.length || !primary.some(file => file.text.trim())) throw new Error("No nonempty complete primary textual representation is available.");
  const text = JSON.stringify({ schemaVersion: "v4-full-text-reading-projection-v1", resolvedId: identity.id,
    representation: acquisition.representation, files: primary.map(file => ({ fileName: file.fileName, text: file.text })) });
  const bytes = Buffer.from(text), hash = acquisitionHash(bytes), live = !observation.cacheProvenance && acquisition.http.liveRetrievalPerformed;
  const responseHash = acquisition.representation === "tex" ? acquisition.archive!.rawSha256 : seed.files[0].rawSha256;
  const response = acquisition.http.observations.find(item => item.status === "ok" && item.rawResponse.complete && item.rawResponse.sha256 === responseHash);
  if (!response) throw new Error("No complete acquired response binds this representation.");
  return { schemaVersion: "v4-program-evidence-record-v1", category: "literature_document", accessLevel: "full_text",
    title: `${doi ? "DOI" : "arXiv"} ${identity.id} — complete ${acquisition.representation === "tex" ? "original TeX text" : "PDF text extraction"} (not scientifically reviewed)`,
    sourceUrl: doi ? `https://doi.org/${doi}` : `https://arxiv.org/abs/${identity.id}`, sourceIdentity: doi ? `https://doi.org/${doi}` : `https://arxiv.org/abs/${query.query}`,
    observedAt: response.finishedAt, query: query.query, provider: query.provider,
    fileName: `${query.id.replace(/:/g, "_")}-full-text.json`, mediaType: "application/json", contentBase64: bytes.toString("base64"), text,
    rawSha256: hash, rawBytes: bytes.length, textSha256: hash, textBytes: bytes.length,
    acquisition: observation.cacheProvenance ? "program_cached" : live ? "program_observed" : "injected_test_not_live", liveRetrievalByApplication: live,
    ...(observation.cacheProvenance ? { cacheProvenance: structuredClone(observation.cacheProvenance) } : {}),
    representation: acquisition.representation!, sourcePackage,
    receiptBinding: { planSha256: result.receipt.planSha256, sourceScopeSha256: result.receipt.sourceScopeSha256, queryId: query.id,
      requestedId: query.query, resolvedId: identity.id, responseSha256: responseHash,
      sourceResponseLocator: "complete sourcePackage primary files; original response in matching acquisitionReceipt HTTP observation",
      sourcePackageSha256: acquisitionHash(JSON.stringify(sourcePackage)) },
    limitations: [...baseLimitations.slice(1, 4), ...acquisition.limitations, ...(observation.cacheProvenance
      ? ["Verified exact-version cached original, not a current HTTP acquisition. Original acquisition time and response remain historical provenance. Current-task admission, complete reading and scientific assessment are required; no prior scientific judgment was reused."]
      : live ? [] : ["Injected test acquisition and extraction are not a live full-text retrieval."])] };
}

/** Validate a cache object using the same source-byte, extraction and exact-version proof as live admission. */
export function validateFullTextCacheEntry(value: unknown): asserts value is FullTextCacheEntry {
  if (!plain(value) || Object.keys(value).sort().join() !== "acquisitionReceipt,cachedAt,originPlanSha256,originSourceScopeSha256,originalRequestedId,provider,resolvedId,schemaVersion,sourcePackage,textSha256"
    || value.schemaVersion !== FULL_TEXT_CACHE_SCHEMA || value.provider !== "arxiv" || typeof value.resolvedId !== "string"
    || !parseAcquisitionArxivId(value.resolvedId).version || ![value.originPlanSha256, value.originSourceScopeSha256, value.textSha256].every(sha)
    || typeof value.cachedAt !== "string" || !Number.isFinite(Date.parse(value.cachedAt))) throw new Error("Invalid cache original identity or provenance.");
  const entry = value as unknown as FullTextCacheEntry, receipt = entry.acquisitionReceipt;
  validateAcquisition({ id: "cache-original", provider: "arxiv", query: entry.originalRequestedId }, receipt);
  const requested = parseAcquisitionArxivId(entry.originalRequestedId);
  const metadata = receipt.http.observations.filter(row => row.requestUrl === arxivMetadataUrl(requested.id));
  // validateAcquisition above already verifies the complete fallback HTML pins the exact
  // version, its original bytes and the complete source response. Preserve that earlier
  // failed metadata fact, but do not mistake it for an unresolved failure of the source.
  // This narrow exception does not cover body failures, duplicate metadata attempts,
  // guessed versions, rate limits, or a fallback without the existing full version proof.
  const replacedMetadataFailure = !requested.version && metadata.length === 1 && canFallbackArxivMetadata(metadata[0])
    && receipt.http.observations.some(row => row.requestUrl === arxivAbstractUrl(requested.id) && row.status === "ok" && row.rawResponse.complete)
    ? metadata[0] : null;
  if (receipt.status !== "acquired" || receipt.resolvedId !== entry.resolvedId || receipt.http.transportMode !== "live" || !receipt.http.liveRetrievalPerformed
    || receipt.http.observations.some(row => row.httpStatus === 429 || (!row.rawResponse.complete || row.status === "failed") && row !== replacedMetadataFailure)
    || Date.parse(entry.cachedAt) < Date.parse(receipt.http.finishedAt)) throw new FullTextCacheIneligibleError("Only complete successful original live acquisitions can be cached; not tests, unresolved source results or rate limits.");
  for (const key of ["maxRequests", "maxResponseBytes", "maxTotalBytes", "requestMs", "totalMs", "maxRedirects"] as const)
    if (!Number.isSafeInteger(receipt.http.limits[key]) || receipt.http.limits[key] < (key === "maxRedirects" ? 0 : 1)
      || receipt.http.limits[key] > LIVE_FULL_TEXT_LIMITS[key]) throw new Error("Cached original enlarged its acquisition limits.");
  if (receipt.http.dispatchedRequests > receipt.http.limits.maxRequests || receipt.http.responseBytesObserved > receipt.http.limits.maxTotalBytes
    || receipt.http.observations.some(row => row.rawResponse.byteLength > receipt.http.limits.maxResponseBytes)) throw new Error("Cached original exceeded its acquisition budget.");
  const seed = readSourcePackageSeed({ ...entry.sourcePackage, acquisitionReceipt: receipt });
  const primary = seed.files.filter(file => file.role === "source");
  const projection = JSON.stringify({ schemaVersion: "v4-full-text-reading-projection-v1", resolvedId: entry.resolvedId,
    representation: receipt.representation, files: primary.map(file => ({ fileName: file.fileName, text: file.text })) });
  if (!primary.length || !primary.some(file => file.text.trim()) || acquisitionHash(projection) !== entry.textSha256
    || seed.files.reduce((sum, file) => sum + file.textBytes, 0) > LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes)
    throw new Error("Cache full-text projection changed or is incomplete.");
}
function cacheProvenance(entry: FullTextCacheEntry): FullTextCacheProvenance {
  const { acquisitionReceipt, sourcePackage, ...metadata } = entry;
  return { ...metadata, cacheEntrySha256: fullTextCacheHash(entry), reusedAt: new Date().toISOString(),
    originalAcquisitionSha256: fullTextCacheHash(acquisitionReceipt), sourcePackageSha256: acquisitionHash(JSON.stringify(sourcePackage)),
    currentHttpRequests: 0, scientificReadingReused: false };
}
function validateCachedObservation(query: LiveFullTextQuery, observation: FullTextObservation, evidence: AcquiredFullTextRecord): void {
  const proof = observation.cacheProvenance!;
  if (!plain(proof) || Object.keys(proof).sort().join() !== "cacheEntrySha256,cachedAt,currentHttpRequests,originPlanSha256,originSourceScopeSha256,originalAcquisitionSha256,originalRequestedId,provider,resolvedId,reusedAt,schemaVersion,scientificReadingReused,sourcePackageSha256,textSha256"
    || query.provider !== "arxiv" || query.query !== proof.resolvedId || !parseAcquisitionArxivId(query.query).version
    || observation.status !== "acquired" || observation.observedAt !== proof.reusedAt || proof.currentHttpRequests !== 0 || proof.scientificReadingReused !== false
    || !Number.isFinite(Date.parse(proof.reusedAt)) || Date.parse(proof.reusedAt) < Date.parse(proof.cachedAt)) throw new Error("Invalid current-task cached original binding.");
  const entry = { schemaVersion: proof.schemaVersion, provider: proof.provider, resolvedId: proof.resolvedId,
    originalRequestedId: proof.originalRequestedId, cachedAt: proof.cachedAt, originPlanSha256: proof.originPlanSha256,
    originSourceScopeSha256: proof.originSourceScopeSha256, textSha256: proof.textSha256,
    acquisitionReceipt: observation.acquisitionReceipt!, sourcePackage: evidence.sourcePackage };
  validateFullTextCacheEntry(entry);
  if (fullTextCacheHash(entry) !== proof.cacheEntrySha256 || fullTextCacheHash(entry.acquisitionReceipt) !== proof.originalAcquisitionSha256
    || acquisitionHash(JSON.stringify(entry.sourcePackage)) !== proof.sourcePackageSha256 || evidence.textSha256 !== entry.textSha256)
    throw new Error("Cached original bytes, source package or provenance hash changed.");
}

/** Safe, bounded public-source reads. Optional engine-owned cache stores verified originals only;
 * no research session is mutated and the caller must durably admit the complete current-task result. */
export async function retrieveLiveFullText(input: LiveFullTextInput, dependencies: LiveFullTextDependencies = {}): Promise<LiveFullTextResult> {
  const { plan, limits } = validateInput(input);
  if (dependencies.pdfExtractor && !dependencies.transport) throw new Error("A replaced PDF extractor is an injected-test seam, not production acquisition.");
  // Reuse the existing transport/DNS policy validation without performing a request.
  const policy = new BoundedAcquisitionClient(limits, dependencies);
  // One process-local recovery allowance across every source in this existing retrieval operation.
  const sourceDependencies = { ...dependencies, arxivRateLimitRecoveryScope: createArxivRateLimitRecoveryScope() };
  const startedAt = new Date().toISOString(), deadline = performance.now() + limits.totalMs;
  const cacheSignal = () => AbortSignal.any([...(dependencies.signal ? [dependencies.signal] : []),
    AbortSignal.timeout(Math.max(1, Math.floor(deadline - performance.now())))]);
  const hasDoi = plan.some(query => query.provider === "inspire");
  const result: LiveFullTextResult = { receipt: { schemaVersion: hasDoi ? "v4-live-full-text-receipt-v2" : "v4-live-full-text-receipt-v1", sourceScopeSha256: input.sourceScopeSha256,
    planSha256: acquisitionHash(JSON.stringify(plan)), queries: plan, limits: { ...LIVE_FULL_TEXT_LIMITS }, acquisitionLimits: limits,
    startedAt, finishedAt: startedAt, transportMode: policy.transportMode, liveRetrievalPerformed: false,
    dispatchedRequests: 0, responseBytesObserved: 0, admittedTextBytes: 0, observations: [], limitations: hasDoi
      ? ["Exact canonical arXiv or DOI identities only. DOI acquisition requires a unique exact INSPIRE metadata match and an explicitly public INSPIRE-hosted full-text PDF; no arbitrary URL, publisher scraping, scientific selection or access-control bypass.", ...baseLimitations.slice(1)] : [...baseLimitations] }, evidenceRecords: [] };
  const refresh = () => {
    const acquisitions = result.receipt.observations.flatMap(item => item.acquisitionReceipt && !item.cacheProvenance ? [item.acquisitionReceipt] : []);
    result.receipt.dispatchedRequests = acquisitions.reduce((sum, item) => sum + item.http.dispatchedRequests, 0);
    result.receipt.responseBytesObserved = acquisitions.reduce((sum, item) => sum + item.http.responseBytesObserved, 0);
    result.receipt.liveRetrievalPerformed = policy.transportMode === "live" && result.receipt.dispatchedRequests > 0;
    result.receipt.admittedTextBytes = result.receipt.observations.filter(item => item.status === "acquired").reduce((sum, item) => sum + item.decodedTextBytes, 0);
    result.receipt.finishedAt = new Date().toISOString();
  };
  for (const query of plan) {
    refresh();
    const observation: FullTextObservation = { queryId: query.id, requestedId: query.query, resolvedId: null, observedAt: new Date().toISOString(),
      status: "not_dispatched", acquisitionReceipt: null, representation: null, sourcePackageSha256: null, decodedTextBytes: 0, issues: [], limitations: [] };
    result.receipt.observations.push(observation);
    const remainingMs = Math.floor(deadline - performance.now());
    const remainingRequests = limits.maxRequests - result.receipt.dispatchedRequests;
    // Reserve serialized room for headers/inventory/failed observations before the next fetch.
    // Tighten compressed HTTP bytes only. Expanded archive/text/inventory have independent
    // bounded guards; final complete-record admission still checks its actual serialized size.
    // No bytes already observed are discarded.
    // Reserve exact worst-case base64 expansion for the retained HTTP bytes.
    // Decoded text/package expansion is separately bounded and the complete
    // evidence candidate is size-checked before admission below. Multiplying
    // compressed bytes by twelve conflated these independent representations.
    const storageBound = Math.floor((LIVE_FULL_TEXT_LIMITS.maxResultBytes - bytesOf(result) - 128 * 1024) * 3 / 4);
    const remainingBytes = Math.min(limits.maxTotalBytes - result.receipt.responseBytesObserved, storageBound);
    if (dependencies.signal?.aborted || remainingMs < 1 || remainingRequests < 1 || remainingBytes < 1) {
      observation.issues.push("Shared cancellation, time, request, byte or retained-result budget exhausted before dispatch."); continue;
    }
    if (dependencies.fullTextCache?.enabled && query.provider === "arxiv") {
      if (parseAcquisitionArxivId(query.query).version) {
        const cached = await readFullTextCache(dependencies.fullTextCache, query.query, validateFullTextCacheEntry, cacheSignal());
        observation.limitations.push(cached.diagnostic);
        if (cached.entry && !dependencies.signal?.aborted && performance.now() < deadline) {
          const entry = cached.entry;
          observation.acquisitionReceipt = entry.acquisitionReceipt; observation.resolvedId = entry.resolvedId;
          observation.representation = entry.acquisitionReceipt.representation; observation.cacheProvenance = cacheProvenance(entry);
          observation.observedAt = observation.cacheProvenance.reusedAt;
          const seed = readSourcePackageSeed({ ...entry.sourcePackage, acquisitionReceipt: entry.acquisitionReceipt });
          observation.decodedTextBytes = seed.files.reduce((sum, file) => sum + file.textBytes, 0);
          const evidence = makeRecord(result, query, observation, seed);
          observation.sourcePackageSha256 = evidence.receiptBinding.sourcePackageSha256; observation.status = "acquired";
          result.evidenceRecords.push(evidence);
          if (result.receipt.admittedTextBytes + observation.decodedTextBytes > LIVE_FULL_TEXT_LIMITS.maxTextBytes
            || bytesOf(result) > LIVE_FULL_TEXT_LIMITS.maxResultBytes - 128 * 1024) {
            result.evidenceRecords.pop(); observation.status = "not_dispatched"; observation.acquisitionReceipt = null;
            observation.resolvedId = null; observation.representation = null; observation.sourcePackageSha256 = null;
            observation.decodedTextBytes = 0; delete observation.cacheProvenance;
            observation.issues.push("Complete cached original exceeds the existing shared text or retained-result budget; no truncation, network retry or evidence admission.");
          }
          continue;
        }
      } else observation.limitations.push("Unversioned arXiv requests do not reuse a historical latest cache entry; current version resolution remains required. Use an already verified explicit version only when scientifically intended.");
    }
    if (dependencies.signal?.aborted || performance.now() >= deadline) {
      observation.issues.push("Original operation cancelled or expired during cache lookup; no HTTP dispatch."); continue;
    }
    // A provider's unresolved access delay blocks only new HTTP to that provider.
    // Verified exact-version cache reads above use no HTTP and retain all existing
    // cancellation, deadline, integrity and shared-budget checks. Independent,
    // already-declared providers do not inherit this delay or gain extra retries.
    const providerObservations = result.receipt.observations.flatMap(item => {
      const receipt = item.acquisitionReceipt;
      return item.cacheProvenance || !receipt || (receipt.provider ?? "arxiv") !== query.provider ? [] : receipt.http.observations;
    });
    if (arxivAcquisitionDeferred(providerObservations)) {
      observation.issues.push(query.provider === "arxiv"
        ? "Remaining arXiv acquisition deferred after provider rate limiting or Retry-After; no alternate endpoint or additional arXiv paper dispatched in this operation."
        : "Remaining INSPIRE acquisition deferred after provider rate limiting or Retry-After; no alternate endpoint or additional DOI dispatched in this operation.");
      continue;
    }
    const sourceLimits = { ...limits, maxRequests: remainingRequests, maxResponseBytes: Math.min(limits.maxResponseBytes, remainingBytes), maxTotalBytes: remainingBytes,
      totalMs: Math.max(1, Math.floor(deadline - performance.now())) };
    const acquired = query.provider === "inspire" ? await acquireDoiSource({ doi: query.query, limits: sourceLimits }, dependencies)
      : await acquireArxivSource({ arxivId: query.query, representation: "prefer_tex", limits: sourceLimits }, sourceDependencies);
    observation.acquisitionReceipt = acquired.acquisitionReceipt;
    observation.resolvedId = acquired.acquisitionReceipt.resolvedId;
    observation.representation = acquired.acquisitionReceipt.representation;
    observation.observedAt = acquired.acquisitionReceipt.http.finishedAt;
    observation.status = "unavailable";
    observation.issues = [...acquired.acquisitionReceipt.issues];
    observation.limitations.push(...acquired.acquisitionReceipt.limitations);
    if (!acquired.sourcePackageInput) continue;
    observation.status = "preparation_failed";
    try {
      validateAcquisition(query, acquired.acquisitionReceipt);
      const extractor = dependencies.pdfExtractor ?? defaultSourcePackagePdfExtractor;
      const boundedExtractor: SourcePackagePdfExtractor = { version: extractor.version, extract: async (bytes, extractionLimits, signal) => {
        const available = Math.floor(deadline - performance.now());
        if (available < 1) throw new Error("Full-text operation deadline expired before PDF extraction.");
        const combined = AbortSignal.any([...(signal ? [signal] : []), ...(dependencies.signal ? [dependencies.signal] : []), AbortSignal.timeout(available)]);
        let rejectCancelled!: (error: Error) => void;
        const cancelled = new Promise<never>((_resolve, reject) => { rejectCancelled = reject; });
        const abort = () => rejectCancelled(new Error("Full-text PDF extraction cancelled or reached the shared operation deadline."));
        combined.addEventListener("abort", abort, { once: true });
        try {
          combined.throwIfAborted();
          return await Promise.race([extractor.extract(bytes, { ...extractionLimits, maxTextBytes: LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes,
            pdfTimeoutMs: Math.min(extractionLimits.pdfTimeoutMs, available) }, combined), cancelled]);
        } finally { combined.removeEventListener("abort", abort); }
      } };
      const seed = await buildAcquiredSourcePackage(acquired.sourcePackageInput, acquired.acquisitionReceipt, { pdfExtractor: boundedExtractor });
      if (dependencies.signal?.aborted || performance.now() >= deadline) throw new Error("Full-text operation expired during preparation; original acquisition is retained without a reading claim.");
      observation.decodedTextBytes = seed.files.reduce((sum, file) => sum + file.textBytes, 0);
      if (observation.decodedTextBytes > LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes
        || result.receipt.admittedTextBytes + observation.decodedTextBytes > LIVE_FULL_TEXT_LIMITS.maxTextBytes)
        throw new Error("Complete decoded text exceeds the per-document or shared full-text limit; no truncated reading is admitted.");
      const evidence = makeRecord(result, query, observation, seed);
      observation.sourcePackageSha256 = evidence.receiptBinding.sourcePackageSha256;
      observation.status = "acquired";
      result.evidenceRecords.push(evidence);
      if (bytesOf(result) > LIVE_FULL_TEXT_LIMITS.maxResultBytes - 128 * 1024) {
        result.evidenceRecords.pop();
        throw new Error("Complete evidence record exceeds remaining retained-result budget; original acquisition receipt remains available, without a full-text record.");
      }
      if (dependencies.fullTextCache?.enabled && policy.transportMode === "live" && query.provider === "arxiv") {
        const entry: FullTextCacheEntry = { schemaVersion: FULL_TEXT_CACHE_SCHEMA, provider: "arxiv", resolvedId: acquired.acquisitionReceipt.resolvedId!,
          originalRequestedId: query.query, cachedAt: new Date().toISOString(), originPlanSha256: result.receipt.planSha256,
          originSourceScopeSha256: input.sourceScopeSha256, acquisitionReceipt: acquired.acquisitionReceipt,
          sourcePackage: evidence.sourcePackage, textSha256: evidence.textSha256 };
        observation.limitations.push(await writeFullTextCache(dependencies.fullTextCache, entry, validateFullTextCacheEntry, cacheSignal()));
      }
    } catch (error) {
      observation.status = "preparation_failed"; observation.sourcePackageSha256 = null;
      observation.issues.push(error instanceof Error ? error.message : "Source preparation failed; original acquisition receipt retained.");
    }
  }
  refresh();
  trusted.set(result, structuredClone(result));
  return result;
}

/** Mechanical stored-byte and projection validation, no network, PDF re-extraction or promotion of operator evidence. */
export function validateStoredLiveFullTextResult(value: unknown): asserts value is LiveFullTextResult {
  if (!plain(value) || !plain(value.receipt) || !Array.isArray(value.evidenceRecords)) throw new Error("Malformed full-text result.");
  const result = value as unknown as LiveFullTextResult, receipt = result.receipt;
  const { plan, limits } = validateInput({ sourceScopeSha256: receipt.sourceScopeSha256, queries: receipt.queries, limits: receipt.acquisitionLimits });
  if (Object.entries(limits).some(([key, value]) => value > receipt.limits[key as keyof typeof receipt.limits]))
    throw new Error("Acquisition limits exceed the declared historical full-text policy.");
  if (receipt.schemaVersion !== (plan.some(query => query.provider === "inspire") ? "v4-live-full-text-receipt-v2" : "v4-live-full-text-receipt-v1") || receipt.planSha256 !== acquisitionHash(JSON.stringify(plan))
    || ![LIVE_FULL_TEXT_LIMITS, LEGACY_FULL_TEXT_LIMITS].some(policy => isDeepStrictEqual(receipt.limits, policy)) || !isDeepStrictEqual(receipt.acquisitionLimits, limits)
    || !Array.isArray(receipt.observations) || receipt.observations.length !== plan.length || bytesOf(result) > LIVE_FULL_TEXT_LIMITS.maxResultBytes)
    throw new Error("Full-text result differs from its bounded versioned plan.");
  let requests = 0, observedBytes = 0, admittedTextBytes = 0;
  validateArxivRateLimitRecoveries(receipt.observations.flatMap(item => item.cacheProvenance ? [] : item.acquisitionReceipt?.http.observations ?? []));
  const expectedRecords: AcquiredFullTextRecord[] = [];
  for (const [index, query] of plan.entries()) {
    const observation = receipt.observations[index];
    if (observation.queryId !== query.id || observation.requestedId !== query.query || !["acquired", "unavailable", "preparation_failed", "not_dispatched"].includes(observation.status))
      throw new Error("Full-text query observation binding changed.");
    if (observation.cacheProvenance && (observation.status !== "acquired"
      || Date.parse(observation.cacheProvenance.reusedAt) < Date.parse(receipt.startedAt)
      || Date.parse(observation.cacheProvenance.reusedAt) > Date.parse(receipt.finishedAt))) throw new Error("Cache reuse requires a successful current-operation observation.");
    const acquisition = observation.acquisitionReceipt;
    if (acquisition) {
      validateAcquisitionBytes(acquisition);
      const accountingLimits = observation.cacheProvenance ? LIVE_FULL_TEXT_LIMITS : limits;
      for (const key of Object.keys(limits) as (keyof AcquisitionLimits)[])
        if (!Number.isSafeInteger(acquisition.http.limits[key]) || acquisition.http.limits[key] < (key === "maxRedirects" ? 0 : 1)
          || acquisition.http.limits[key] > accountingLimits[key]) throw new Error("A stored full-text source sub-operation enlarged the operation limits.");
      if (acquisition.http.dispatchedRequests > acquisition.http.limits.maxRequests
        || acquisition.http.observations.some(response => response.rawResponse.byteLength > acquisition.http.limits.maxResponseBytes)
        || acquisition.http.observations.reduce((sum, response) => sum + response.rawResponse.byteLength, 0) > acquisition.http.limits.maxTotalBytes)
        throw new Error("Full-text retained source bytes or requests exceed the recorded sub-operation caps.");
      // Failed acquisition facts remain valid evidence even when an unsafe identity redirect was rejected.
      try { validateAcquisition(observation.cacheProvenance ? { ...query, query: observation.cacheProvenance.originalRequestedId } : query, acquisition); }
      catch (error) { if (observation.status === "acquired") throw error; }
      if ((!observation.cacheProvenance && acquisition.http.transportMode !== receipt.transportMode)
        || acquisition.requestedId !== (observation.cacheProvenance?.originalRequestedId ?? query.query)
        || acquisition.resolvedId !== observation.resolvedId || acquisition.representation !== observation.representation)
        throw new Error("Full-text acquisition observation changed.");
      if (!observation.cacheProvenance) { requests += acquisition.http.dispatchedRequests; observedBytes += acquisition.http.responseBytesObserved; }
    } else if (observation.status !== "not_dispatched" || observation.resolvedId !== null || observation.representation !== null
      || observation.decodedTextBytes !== 0) throw new Error("An attempted full-text query lost its acquisition receipt.");
    if (observation.status !== "acquired") {
      if (observation.sourcePackageSha256 !== null || result.evidenceRecords.some(item => item.receiptBinding.queryId === query.id))
        throw new Error("Unsuccessful acquisition cannot supply a full-text record.");
      continue;
    }
    if (!acquisition || acquisition.status !== "acquired") throw new Error("Full-text access requires an acquired source receipt.");
    const matches = result.evidenceRecords.filter(item => item.receiptBinding.queryId === query.id);
    if (matches.length !== 1) throw new Error("Each successful full-text query requires exactly one complete evidence record.");
    const evidence = matches[0];
    if (observation.cacheProvenance) validateCachedObservation(query, observation, evidence);
    const seed = readSourcePackageSeed({ ...evidence.sourcePackage, acquisitionReceipt: acquisition });
    const expected = makeRecord(result, query, observation, seed);
    const decoded = seed.files.reduce((sum, file) => sum + file.textBytes, 0);
    if (!isDeepStrictEqual(evidence, expected) || observation.sourcePackageSha256 !== expected.receiptBinding.sourcePackageSha256
      || observation.decodedTextBytes !== decoded || decoded > LIVE_FULL_TEXT_LIMITS.maxDocumentTextBytes) throw new Error("Full-text original bytes, extraction, identity, projection or representation changed.");
    admittedTextBytes += decoded; expectedRecords.push(expected);
  }
  if (!isDeepStrictEqual(result.evidenceRecords, expectedRecords) || requests !== receipt.dispatchedRequests || observedBytes !== receipt.responseBytesObserved
    || admittedTextBytes !== receipt.admittedTextBytes || admittedTextBytes > LIVE_FULL_TEXT_LIMITS.maxTextBytes || requests > limits.maxRequests
    || receipt.liveRetrievalPerformed !== (receipt.transportMode === "live" && requests > 0)) throw new Error("Full-text operation accounting or evidence inventory changed.");
}
