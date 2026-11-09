import { isDeepStrictEqual } from "node:util";
import { BoundedAcquisitionClient, acquisitionHash, type AcquisitionDependencies, type AcquisitionLimits } from "./acquisitionHttp.js";
import { parseArxivAtom, parseInspireLiterature, type LiteratureHit, canonicalArxivBaseId } from "./acquisitionMetadata.js";

export interface LiveLiteratureQuery { id: string; provider: "arxiv" | "inspire"; query: string; maxResults?: number }
export interface LiveLiteratureInput { sourceScopeSha256: string; queries: LiveLiteratureQuery[]; limits?: Partial<AcquisitionLimits> }
export interface AcquiredEvidenceRecord extends Record<string, unknown> {
  schemaVersion: "v4-program-evidence-record-v1";
  category: "literature_search" | "literature_document"; title: string; sourceUrl: string; observedAt: string;
  accessLevel: "metadata" | "abstract"; query: string; provider: string; fileName: string; mediaType: "text/plain";
  contentBase64: string; text: string; rawSha256: string; rawBytes: number; textSha256: string; textBytes: number;
  acquisition: "program_observed" | "injected_test_not_live"; liveRetrievalByApplication: boolean;
  /** Exact provider identities when supplied (INSPIRE arxiv_eprints/dois or the arXiv entry id); they enable exact later full-text requests. */
  arxivId?: string; doi?: string;
  receiptBinding: { planSha256: string; sourceScopeSha256: string; queryId: string; responseSha256: string; sourceResponseLocator: string };
  limitations: string[];
}
export interface LiveLiteratureResult {
  receipt: {
    schemaVersion: "v4-live-literature-receipt-v1"; sourceScopeSha256: string; planSha256: string;
    queries: LiveLiteratureQuery[]; http: ReturnType<BoundedAcquisitionClient["snapshot"]>;
    observations: { queryId: string; provider: string; query: string; requestUrl: string; observedAt: string;
      status: "hits" | "zero_hits" | "partial_invalid_records" | "invalid_schema" | "request_failed";
      totalAvailable: number | null; rawHitCount: number | null; invalidHitIndexes: number[]; hits: LiteratureHit[]; responseSha256: string; error?: string }[];
    limitations: string[];
  };
  evidenceRecords: AcquiredEvidenceRecord[];
}
const trusted = new WeakMap<object, LiveLiteratureResult>();
// INSPIRE's documented fields projection avoids transporting references and
// unrelated record graphs. Every returned abstract and the exact projected
// response remain complete; this is not local truncation or a full-text read.
const INSPIRE_METADATA_FIELDS = "control_number,titles,abstracts,arxiv_eprints,dois,publication_info";
/** Exact operational URL shared with immutable-receipt verification; no query inference. */
export function liveLiteratureQueryUrl(query: LiveLiteratureQuery): string {
  const params = new URLSearchParams(query.provider === "arxiv" ? { search_query: query.query, start: "0", max_results: String(query.maxResults ?? 10) }
    : { q: query.query, page: "1", size: String(query.maxResults ?? 10), fields: INSPIRE_METADATA_FIELDS });
  return `${query.provider === "arxiv" ? "https://export.arxiv.org/api/query" : "https://inspirehep.net/api/literature"}?${params}`;
}
/** Dedicated internal admission can reject serialized/modified claims to engine observation. */
export function assertTrustedLiveLiteratureResult(result: unknown): asserts result is LiveLiteratureResult {
  if (!result || typeof result !== "object" || !isDeepStrictEqual(result, trusted.get(result))) throw new Error("A fresh unmodified application literature result is required.");
}
function checkInput(input: LiveLiteratureInput) {
  if (!input || Object.keys(input).some(key => !["sourceScopeSha256", "queries", "limits"].includes(key)) || !/^[a-f0-9]{64}$/.test(input.sourceScopeSha256)
    || !Array.isArray(input.queries) || !input.queries.length || input.queries.length > 16) throw new Error("Provide a source-bound bounded explicit query plan.");
  const ids = new Set<string>();
  for (const query of input.queries) {
    if (!query || Object.keys(query).some(key => !["id", "provider", "query", "maxResults"].includes(key))
      || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,80}$/.test(query.id) || ids.has(query.id) || !["arxiv", "inspire"].includes(query.provider)
      || typeof query.query !== "string" || !query.query.trim() || query.query.length > 4096 || [...query.query].some(character => { const code = character.charCodeAt(0); return code < 32 && ![9, 10, 13].includes(code); })
      || query.maxResults !== undefined && (!Number.isSafeInteger(query.maxResults) || query.maxResults < 1 || query.maxResults > 50)) throw new Error("Invalid exact literature query; nothing was dispatched.");
    ids.add(query.id);
  }
}
/** Queries are authored/user-provided. This connector does not invent science, rank relevance, page silently or claim full-text access. */
export async function retrieveLiveLiterature(input: LiveLiteratureInput, dependencies: AcquisitionDependencies = {}): Promise<LiveLiteratureResult> {
  checkInput(input);
  const plan = structuredClone(input.queries), client = new BoundedAcquisitionClient(input.limits, dependencies);
  const planSha256 = acquisitionHash(JSON.stringify(plan));
  const result: LiveLiteratureResult = { receipt: { schemaVersion: "v4-live-literature-receipt-v1", sourceScopeSha256: input.sourceScopeSha256, planSha256,
    queries: plan, http: client.snapshot(), observations: [], limitations: [
      "Only the exact supplied queries are dispatched. Returned results and reported totals describe bounded provider responses, not exhaustive literature coverage.",
      "Metadata and complete returned abstracts are not full-text readings, visual inspection, novelty conclusions or scientific acceptance. Additional INSPIRE abstracts remain in the exact raw response; the first returned abstract is separately exposed.",
      `INSPIRE requests only these metadata fields: ${INSPIRE_METADATA_FIELDS}. Other record fields (including authors and references) are not requested; the exact projection is recorded in the HTTP URL.`,
      "HTTP entity bytes and every failed/redirect request are retained within explicit caps. A retained prefix is never labeled a complete response. No paid model API or external write is used.",
      "Budgets span this operation, not future calls; the orchestrator must enforce persistent session/request budgets before invoking another operation."] }, evidenceRecords: [] };
  for (const query of plan) {
    const requestUrl = liveLiteratureQueryUrl(query);
    const response = await client.get(requestUrl);
    const observation: LiveLiteratureResult["receipt"]["observations"][number] = { queryId: query.id, provider: query.provider, query: query.query, requestUrl,
      observedAt: response.finishedAt, status: "request_failed", totalAvailable: null, rawHitCount: null, invalidHitIndexes: [], hits: [], responseSha256: response.rawResponse.sha256 };
    result.receipt.observations.push(observation);
    let rawText: string | undefined;
    if (response.rawResponse.complete) {
      try { rawText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(response.rawResponse.contentBase64, "base64")); }
      catch { observation.error = "Provider response was not strict UTF-8."; }
    }
    const addEvidence = (text: string, title: string, category: AcquiredEvidenceRecord["category"], accessLevel: AcquiredEvidenceRecord["accessLevel"], index: string, locator: string, sourceUrl: string,
      identity: { arxivId?: string; doi?: string } = {}) => {
      if (!text.trim()) return;
      const arxivMatch = /^https?:\/\/arxiv\.org\/abs\/(.+)$/.exec(sourceUrl);
      const arxivId = identity.arxivId ?? (arxivMatch ? canonicalArxivBaseId(arxivMatch[1]) : undefined);
      const bytes = Buffer.from(text), sha256 = acquisitionHash(bytes), live = client.transportMode === "live" && response.dispatched;
      result.evidenceRecords.push({ schemaVersion: "v4-program-evidence-record-v1", category, title: title.length <= 512 ? title : `${query.provider} returned abstract ${index} (full title retained in response)`, sourceUrl, observedAt: response.finishedAt,
        accessLevel, query: query.query, provider: query.provider, fileName: `${query.id}-${index}.txt`, mediaType: "text/plain", contentBase64: bytes.toString("base64"), text,
        rawSha256: sha256, rawBytes: bytes.length, textSha256: sha256, textBytes: bytes.length,
        acquisition: live ? "program_observed" : "injected_test_not_live", liveRetrievalByApplication: live,
        ...(category === "literature_document" && arxivId ? { arxivId } : {}), ...(category === "literature_document" && identity.doi ? { doi: identity.doi } : {}),
        receiptBinding: { planSha256, sourceScopeSha256: input.sourceScopeSha256, queryId: query.id, responseSha256: response.rawResponse.sha256, sourceResponseLocator: locator },
        limitations: [category === "literature_search" ? "Exact provider response; interpret using its receipt status. A failed or malformed response is not zero hits."
          : "Complete returned abstract extracted by a non-executing provider parser; no full paper or figures were obtained.", ...(live ? [] : ["Injected test response, not a live acquisition."])] });
    };
    if (rawText !== undefined) addEvidence(rawText, `${query.provider} exact response for query ${query.id}`, "literature_search", "metadata", "response", "raw HTTP response body", requestUrl);
    if (response.status !== "ok" || rawText === undefined) { observation.error ??= response.error ?? `HTTP acquisition status ${response.status}, ${response.httpStatus ?? "not dispatched"}.`; continue; }
    try {
      const parsed = query.provider === "arxiv" ? parseArxivAtom(rawText) : parseInspireLiterature(rawText);
      observation.hits = parsed.hits; observation.rawHitCount = parsed.rawHitCount; observation.totalAvailable = parsed.totalAvailable; observation.invalidHitIndexes = parsed.invalidHitIndexes;
      observation.status = parsed.invalidHitIndexes.length ? "partial_invalid_records" : parsed.rawHitCount ? "hits" : "zero_hits";
      parsed.hits.forEach((hit, index) => { if (hit.abstract) addEvidence(hit.abstract, hit.title, "literature_document", "abstract", `abstract-${index + 1}`, hit.rawRecordLocator, hit.url, { arxivId: hit.arxivId, doi: hit.doi }); });
    } catch (error) { observation.status = "invalid_schema"; observation.error = error instanceof Error ? error.message : "Invalid provider response."; }
  }
  result.receipt.http = client.snapshot();
  trusted.set(result, structuredClone(result));
  return result;
}
