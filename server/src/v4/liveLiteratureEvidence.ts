import { isDeepStrictEqual } from "node:util";
import { acquisitionHash, validateAcquisitionUrl } from "./acquisitionHttp.js";
import { parseArxivAtom, parseInspireLiterature } from "./acquisitionMetadata.js";
import { liveLiteratureQueryUrl, type LiveLiteratureQuery } from "./liveLiterature.js";
import { validateWorkspaceToolReceipts } from "./workspaceToolRequests.js";
import type { V4Artifact, V4PendingWorkspaceTool } from "./types.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const admitted = (artifact: V4Artifact) => artifact.kind === "external_evidence" && artifact.author === "local_mechanical"
  && artifact.content.schemaVersion === "v4-external-evidence-v1" && artifact.content.admission === "engine_observed";
function exactBytes(raw: Record<string, unknown>): Buffer | null {
  if (typeof raw.contentBase64 !== "string" || !sha(raw.sha256)) return null;
  const bytes = Buffer.from(raw.contentBase64, "base64");
  return bytes.toString("base64") === raw.contentBase64 && bytes.length === raw.byteLength && acquisitionHash(bytes) === raw.sha256 ? bytes : null;
}
function completeReceipt(receipt: Record<string, unknown>, sourceScopeSha256: string, evidence: Record<string, unknown>[]): boolean {
  const plan = receipt.queries, http = rec(receipt.http);
  if (receipt.schemaVersion !== "v4-live-literature-receipt-v1" || receipt.sourceScopeSha256 !== sourceScopeSha256
    || !Array.isArray(plan) || !plan.length || plan.length > 16 || receipt.planSha256 !== acquisitionHash(JSON.stringify(plan))
    || http.transportMode !== "live" || http.liveRetrievalPerformed !== true || !Array.isArray(http.observations)
    || !Array.isArray(receipt.observations) || receipt.observations.length !== plan.length
    || http.dispatchedRequests !== http.observations.length || !http.observations.length) return false;
  const queryIds = new Set<string>(); let cursor = 0, observedBytes = 0;
  for (const [index, value] of plan.entries()) {
    const query = rec(value);
    if (typeof query.id !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,80}$/.test(query.id) || queryIds.has(query.id)
      || !["arxiv", "inspire"].includes(String(query.provider)) || typeof query.query !== "string" || !query.query.trim()
      || query.query.length > 4096 || Object.keys(query).some(key => !["id", "provider", "query", "maxResults"].includes(key))
      || query.maxResults !== undefined && (!Number.isSafeInteger(query.maxResults) || Number(query.maxResults) < 1 || Number(query.maxResults) > 50)) return false;
    queryIds.add(query.id);
    const currentUrl = liveLiteratureQueryUrl(query as unknown as LiveLiteratureQuery), observation = rec(receipt.observations[index]);
    const legacyUrl = new URL(currentUrl); legacyUrl.searchParams.delete("fields");
    const requestUrl = observation.requestUrl;
    if (observation.queryId !== query.id || observation.provider !== query.provider || observation.query !== query.query
      // Older admitted INSPIRE receipts predate the exact metadata projection; only that known URL variant is compatible.
      || typeof requestUrl !== "string" || requestUrl !== currentUrl && !(query.provider === "inspire" && requestUrl === legacyUrl.href)
      || !["hits", "zero_hits"].includes(String(observation.status)) || observation.error !== undefined) return false;
    let url = requestUrl, response: Record<string, unknown>, bytes: Buffer | null;
    // Follow the recorded redirect chain in order; never dispatch or fetch while validating.
    for (;;) {
      response = rec(http.observations[cursor++]); const raw = rec(response.rawResponse); bytes = exactBytes(raw);
      if (response.requestUrl !== url || response.dispatched !== true || raw.complete !== true || !bytes
        || response.observedBytes !== bytes.length || response.error !== undefined) return false;
      observedBytes += bytes.length;
      if (response.status === "ok" && Number.isInteger(response.httpStatus) && Number(response.httpStatus) >= 200 && Number(response.httpStatus) < 300) break;
      if (response.status !== "redirect" || !Number.isInteger(response.httpStatus) || Number(response.httpStatus) < 300 || Number(response.httpStatus) >= 400
        || typeof rec(response.headers).location !== "string") return false;
      url = validateAcquisitionUrl(new URL(String(rec(response.headers).location), url).href).href;
    }
    if (observation.responseSha256 !== rec(response.rawResponse).sha256 || observation.observedAt !== response.finishedAt) return false;
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    const parsed = query.provider === "arxiv" ? parseArxivAtom(text) : parseInspireLiterature(text);
    if (parsed.invalidHitIndexes.length || parsed.rawHitCount > Number(query.maxResults ?? 10)
      || observation.status !== (parsed.rawHitCount ? "hits" : "zero_hits") || observation.totalAvailable !== parsed.totalAvailable
      || observation.rawHitCount !== parsed.rawHitCount || !isDeepStrictEqual(observation.invalidHitIndexes, parsed.invalidHitIndexes)
      || !isDeepStrictEqual(observation.hits, parsed.hits.map((hit, index) => {
        // Stored receipts predate the optional arxivId/doi identity fields; compare on the stored hit's own key set.
        const stored = Array.isArray(observation.hits) ? rec(observation.hits[index]) : {};
        return Object.fromEntries(Object.entries(hit).filter(([key]) => !["arxivId", "doi"].includes(key) || key in stored));
      }))) return false;
    const supplied = (body: string, category: string, accessLevel: string, locator: string, sourceUrl: string) => evidence.some(item => {
      const binding = rec(item.receiptBinding), expected = Buffer.from(body), hash = acquisitionHash(expected);
      return item.schemaVersion === "v4-program-evidence-record-v1" && item.category === category && item.accessLevel === accessLevel
        && item.acquisition === "program_observed" && item.liveRetrievalByApplication === true && item.query === query.query && item.provider === query.provider
        && binding.sourceScopeSha256 === sourceScopeSha256 && binding.planSha256 === receipt.planSha256 && binding.queryId === query.id
        && binding.responseSha256 === observation.responseSha256 && binding.sourceResponseLocator === locator && item.sourceUrl === sourceUrl
        && item.text === body && item.contentBase64 === expected.toString("base64") && item.rawSha256 === hash && item.textSha256 === hash
        && item.rawBytes === expected.length && item.textBytes === expected.length && item.observedAt === observation.observedAt;
    });
    if (!supplied(text, "literature_search", "metadata", "raw HTTP response body", requestUrl)
      || parsed.hits.some(hit => hit.abstract && !supplied(hit.abstract, "literature_document", "abstract", hit.rawRecordLocator, hit.url))) return false;
  }
  return cursor === http.observations.length && http.responseBytesObserved === observedBytes;
}

/** Read existing immutable admission formats; never upgrade operator/test evidence or mutate old sessions.
 * Verified means the complete bounded query plan was retrieved, NOT exhaustive coverage, full-text access or novelty.
 * Partial/failed receipts remain readable supplied-only evidence, never a successful complete retrieval.
 */
export function admittedLiveLiteratureReceipts(artifacts: readonly V4Artifact[]): V4Artifact[] {
  const sourceScope = artifacts.find(item => item.kind === "source_seed" && item.author === "user_seed")?.content.sourceScopeSha256;
  if (!sha(sourceScope)) return [];
  const engine = artifacts.filter(admitted);
  return engine.filter(artifact => {
    try {
      const root = rec(artifact.content.record);
      if (root.category !== "supporting_document" || root.accessLevel !== "supporting_material") return false;
      if (root.schemaVersion === "v4-workspace-retrieval-evidence-v1")
        return completeReceipt(rec(root.receipt), sourceScope, engine.map(item => rec(item.content.record)));
      if (root.schemaVersion !== "v4-workspace-tool-receipt-v1" || root.error !== undefined || root.rejectedRetrievalResult !== undefined) return false;
      const binding = rec(root.workspaceToolBinding), result = rec(root.retrievalResult), receipt = rec(result.receipt);
      if (binding.outcome !== "completed" || typeof binding.attemptId !== "string" || !binding.attemptId || binding.stageId !== artifact.stageId
        || !sha(binding.responseSha256) || !sha(binding.inputFingerprint) || !sha(binding.policySha256) || typeof binding.policyArtifactId !== "string") return false;
      const pending = { schemaVersion: "v4-pending-workspace-tool-v1", ...binding, tool: "literature_search", queries: receipt.queries } as V4PendingWorkspaceTool;
      const matching = artifacts.filter(item => isDeepStrictEqual(rec(item.content.record).workspaceToolBinding, binding));
      validateWorkspaceToolReceipts(pending, "completed", artifacts, matching.map(item => item.id));
      return completeReceipt(receipt, sourceScope, matching.map(item => rec(item.content.record)));
    } catch { return false; } // Legacy/malformed/incomplete records remain readable, without this verified label.
  });
}
