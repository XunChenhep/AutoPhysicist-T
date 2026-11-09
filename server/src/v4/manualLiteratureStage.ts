import { validateResearchValue } from "./scientificValidation.js";
import type { ResearchValueSchema } from "./scientificSchemas.js";
import type { V4Artifact } from "./types.js";

const text: ResearchValueSchema = { type: "string", minLength: 1 };
const strings: ResearchValueSchema = { type: "array", items: text };
const choice = (...values: string[]): ResearchValueSchema => ({ type: "string", enum: values });
const object = (properties: Record<string, ResearchValueSchema>): ResearchValueSchema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
export const MANUAL_LITERATURE_SCHEMA = object({
  summary: text, evidenceScope: choice("supplied_only"),
  references: { type: "array", items: object({ evidenceArtifactId: text, locator: text,
    accessLevel: choice("metadata", "abstract", "full_text", "numeric_payload"), topicRelevance: text, findings: text, limitations: strings }) },
  searchRecords: { type: "array", items: object({ evidenceArtifactId: text, query: text, provider: text,
    status: choice("reported_hits", "reported_zero_hits", "failed", "unknown"), interpretation: text }) },
  unresolvedIssues: strings, limitationsAndUnknowns: strings, downstreamUseRules: { type: "array", items: text, minItems: 1 },
});
export const MANUAL_LITERATURE_INSTRUCTIONS = [
  "Survey the actual Source digest, any supplied ledger, and admitted literature. Under the bound selected-source assessment policy, a valid Digest permits a limited survey even when no Ledger was accepted: disclose the missing Ledger, never claim it was read, and do not infer formula assessment from a complete mechanical catalog. A supplied sparse Ledger preserves unassessed entries for later selected-use assessment in existing derivation/review stages. Legacy requests retain their declared complete-input prerequisites. evidenceScope is supplied_only: use only exact evidence supplied in this request, not model recollection. Program-observed acquisition requires engine_observed admission and its actual retrieval receipt; operator uploads remain operator-reported.",
  "Reference locators are JSON pointers into the exact evidence record (for example /text), not guessed PDF pages. A PDF extraction receipt provides verified page offsets but no visual equation inspection.",
  "An operator-uploaded search response supports reported coverage, never program-verified execution. A program-observed response can support only its exact bounded query/provider/time/status receipt; failed requests are not zero hits. Empty searchRecords means no receipt, not zero hits.",
  "For a request_failed query with no usable raw response, searchRecords may cite the actually read engine-observed v4-workspace-tool-receipt-v1 root artifact with the exact query/provider and status failed or unknown. The bound per-query observation, not the overall tool outcome, establishes the failure. Never label this root receipt reported_hits or reported_zero_hits, fabricate a response artifact, or discard the failure to pass formatting.",
  "You may advance with a limited, candid survey. State unresolved novelty and missing full text; no minimum citation count forces invented references. Later journal evaluation must respect this ceiling.",
];
const rec = (x: unknown): Record<string, unknown> => x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : {};
/** An admitted operational failure is evidence even when there is no response body.
 * The acquisition/admission layer already validates the immutable receipt; bind
 * this particular failed query without converting it into scientific judgment.
 */
function recordedFailedQuery(artifact: V4Artifact | undefined, search: Record<string, unknown>): boolean {
  if (!artifact || artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical"
    || artifact.content.admission !== "engine_observed" || !["failed", "unknown"].includes(String(search.status))) return false;
  const record = rec(artifact.content.record), binding = rec(record.workspaceToolBinding);
  if (record.schemaVersion !== "v4-workspace-tool-receipt-v1" || record.category !== "supporting_document"
    || binding.stageId !== artifact.stageId || binding.inputFingerprint !== artifact.content.sourceInputFingerprint
    || binding.outcome !== "completed") return false;
  const receipt = rec(rec(record.retrievalResult).receipt), http = rec(receipt.http);
  if (receipt.schemaVersion !== "v4-live-literature-receipt-v1" || !Array.isArray(receipt.queries)
    || !Array.isArray(receipt.observations) || !Array.isArray(http.observations)) return false;
  const plans = receipt.queries.map(rec).filter(query => query.query === search.query && query.provider === search.provider);
  if (plans.length !== 1) return false; // No query-id field exists in searchRecords: ambiguous repeated queries cannot be guessed.
  const observations = receipt.observations.map(rec).filter(item => item.queryId === plans[0].id
    && item.query === search.query && item.provider === search.provider);
  if (observations.length !== 1) return false;
  const observation = observations[0];
  return observation.status === "request_failed" && observation.totalAvailable === null && observation.rawHitCount === null
    && Array.isArray(observation.hits) && observation.hits.length === 0 && typeof observation.error === "string" && observation.error.length > 0
    && http.observations.map(rec).some(item => item.requestUrl === observation.requestUrl
      && rec(item.rawResponse).sha256 === observation.responseSha256 && item.finishedAt === observation.observedAt);
}
export function evidencePointer(value: unknown, pointer: string): unknown {
  if (!pointer.startsWith("/") || /~(?![01])/u.test(pointer)) return undefined;
  let item: unknown = value;
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (!item || typeof item !== "object" || !Object.hasOwn(item, key)) return undefined;
    item = (item as Record<string, unknown>)[key];
  }
  return item;
}
export function validateManualLiterature(content: unknown, artifacts: readonly V4Artifact[], reads: readonly string[]): string[] {
  const issues = validateResearchValue(content, MANUAL_LITERATURE_SCHEMA);
  if (issues.length) return issues;
  const c = rec(content);
  for (const reference of c.references as Record<string, unknown>[]) {
    const artifact = artifacts.find(item => item.id === reference.evidenceArtifactId && reads.includes(item.id));
    const record = rec(artifact?.content.record);
    if (artifact?.kind !== "external_evidence" || !["literature_document", "supporting_document", "dataset"].includes(String(record.category))
      || reference.accessLevel !== record.accessLevel || evidencePointer(record, String(reference.locator)) === undefined)
      issues.push("Literature reference must point to actual supplied evidence at its declared access level.");
  }
  for (const search of c.searchRecords as Record<string, unknown>[]) {
    const artifact = artifacts.find(item => item.id === search.evidenceArtifactId && reads.includes(item.id));
    const record = rec(artifact?.content.record);
    const rawResponseMatches = artifact?.kind === "external_evidence" && record.category === "literature_search" && record.query === search.query && record.provider === search.provider;
    if (!rawResponseMatches && !recordedFailedQuery(artifact, search))
      issues.push("Reported search requires its exact admitted query/provider/raw-response record, or a read engine receipt binding that failed query with status failed/unknown; missing is not zero hits.");
  }
  return issues;
}
