import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { validateV4BlobRef, type V4BlobRef } from "./blobStore.js";
import { validatedFullTextResources } from "./fullTextResources.js";
import { validatedReadingNotes } from "./fullTextReading.js";
import { validateStoredLiveFullTextResult } from "./liveFullText.js";
import type { V4Artifact } from "./types.js";
import { FULL_TEXT_CACHE_SCHEMA } from "./fullTextCache.js";

export const RETRIEVAL_OPERATIONAL_FACTS_SCHEMA = "v4-retrieval-operational-facts-v1";
type AcquisitionStatus = "acquired" | "unavailable" | "preparation_failed" | "not_dispatched" | "not_established";
export interface RetrievalQueryOperationalFact {
  queryId: string; requestedId: string; resolvedId: string | null;
  acquisitionStatus: AcquisitionStatus; httpStatuses: number[];
  cacheReuse?: { cacheEntrySha256: string; originalRequestedId: string; resolvedId: string;
    originalHttpStatuses: number[]; currentHttpRequests: 0; scientificReadingReused: false };
  representation: "tex" | "pdf" | null;
  decodedPrimaryTextBytes: number | null; completeProjectionTextBytes: number | null;
  sourceAdmission: "complete_source_recorded" | "resource_descriptor_recorded" | "not_established";
  sourceArtifactIds: string[];
  readingStatus: "complete_reading_note_recorded" | "available_not_read" | "not_established";
  readingNotes: Array<{ artifactId: string; status: string }>;
  observationArtifactIds: string[];
  issues: string[]; limitations: string[];
}
export interface RetrievalOperationFact {
  receiptArtifactId: string; receiptSha256: string; stageId: string;
  recordedToolOutcome: string;
  resultAdmission: "complete_result_recorded" | "complete_result_not_admitted" | "not_established";
  contextNonAdmissionReason: string | null;
  storage: { status: "immutable_outcome_blob_reference_recorded" | "result_embedded_in_receipt" | "not_established";
    outcomeBlob: V4BlobRef | null; serializedResultBytes: number | null; resultSha256: string | null };
  queries: RetrievalQueryOperationalFact[];
}
export interface RetrievalOperationalFacts {
  schemaVersion: typeof RETRIEVAL_OPERATIONAL_FACTS_SCHEMA;
  provenance: "engine_projection_of_immutable_structured_records";
  scientificAssessment: "not_performed";
  operations: RetrievalOperationFact[];
  excludedArtifactIds: string[];
}
const rec = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const rows = (value: unknown) => Array.isArray(value) ? value.map(rec) : [];
const text = (value: unknown) => typeof value === "string" && value.length ? value : null;
const strings = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === "string") ? value as string[] : [];
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;
const isSha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const unique = <T>(values: T[]) => [...new Set(values)];

/** Mechanical projection only. No disk reads, provider calls, prose interpretation or scientific verdicts.
 * A retained blob reference is not a new disk-integrity check. Descriptors are not paper reading.
 * Directly supplied source text may have been read in an attempt unavailable to this projection;
 * absence of a reading note therefore does not establish that direct source text was unread.
 */
export function retrievalOperationalFacts(artifacts: readonly V4Artifact[]): RetrievalOperationalFacts {
  const trusted = (artifact: V4Artifact) => artifacts.filter(item => item.id === artifact.id).length === 1
    && artifact.kind === "external_evidence" && artifact.author === "local_mechanical"
    && artifact.content.schemaVersion === "v4-external-evidence-v1" && artifact.content.admission === "engine_observed"
    && isSha(artifact.content.sourceInputFingerprint) && artifact.sha256 === sha(canonical(artifact.content));
  const resources = validatedFullTextResources(artifacts), notes = validatedReadingNotes(artifacts);
  const facts: RetrievalOperationalFacts = { schemaVersion: RETRIEVAL_OPERATIONAL_FACTS_SCHEMA,
    provenance: "engine_projection_of_immutable_structured_records", scientificAssessment: "not_performed", operations: [], excludedArtifactIds: [] };
  for (const artifact of artifacts) {
    const record = rec(artifact.content.record), unadmitted = rec(record.unadmittedRetrieval), result = rec(record.retrievalResult), receipt = rec(result.receipt);
    if (record.schemaVersion !== "v4-workspace-tool-receipt-v1"
      || !Object.keys(unadmitted).length && !["v4-live-full-text-receipt-v1", "v4-live-full-text-receipt-v2"].includes(String(receipt.schemaVersion))) continue;
    const binding = rec(record.workspaceToolBinding), policy = artifacts.find(item => item.id === binding.policyArtifactId);
    if (!trusted(artifact) || binding.stageId !== artifact.stageId || !text(binding.attemptId) || !isSha(binding.responseSha256)
      || !isSha(binding.inputFingerprint) || !policy || !trusted(policy) || binding.policySha256 !== policy.sha256) {
      facts.excludedArtifactIds.push(artifact.id); continue;
    }
    let completeResult = false;
    if (Object.keys(result).length) {
      try { validateStoredLiveFullTextResult(result); completeResult = true; }
      catch { facts.excludedArtifactIds.push(artifact.id); continue; }
    }
    const boundResources = resources.filter(item => item.record.resourceBinding.rootArtifactId === artifact.id
      && item.record.resourceBinding.rootArtifactSha256 === artifact.sha256);
    const libraries = unique(boundResources.map(item => item.libraryArtifact));
    const metadata = libraries.map(item => ({ artifactId: item.id, receipt: rec(rec(item.content.record).receiptMetadata) }));
    const plans = rows(completeResult ? receipt.queries : unadmitted.queries);
    const sources = [
      { artifactId: artifact.id, observations: rows(completeResult ? receipt.observations : unadmitted.acquisitionOutcomes) },
      { artifactId: artifact.id, observations: rows(unadmitted.queryOutcomes) },
      ...metadata.map(item => ({ artifactId: item.artifactId, observations: rows(item.receipt.observations) })),
    ];
    const queries: RetrievalQueryOperationalFact[] = plans.map(plan => {
      const queryId = text(plan.id) ?? "unknown", requestedId = text(plan.query) ?? "unknown";
      const observations = sources.flatMap(source => source.observations.filter(item => item.queryId === queryId && item.requestedId === requestedId)
        .map(observation => ({ artifactId: source.artifactId, observation })));
      const statuses = unique(observations.map(item => item.observation.status));
      const acquisitionStatus = statuses.length === 1 && ["acquired", "unavailable", "preparation_failed", "not_dispatched"].includes(String(statuses[0]))
        ? statuses[0] as AcquisitionStatus : "not_established";
      const resource = boundResources.filter(item => item.record.resourceBinding.queryId === queryId && item.record.resourceBinding.requestedId === requestedId);
      const directSources = completeResult ? artifacts.filter(item => trusted(item) && item.stageId === artifact.stageId
        && rec(item.content.record).accessLevel === "full_text" && isDeepStrictEqual(rec(item.content.record).workspaceToolBinding, binding)
        && rows(result.evidenceRecords).some(evidence => {
          const body = { ...rec(item.content.record) }; delete body.workspaceToolBinding;
          return rec(evidence.receiptBinding).queryId === queryId && isDeepStrictEqual(body, evidence);
        })) : [];
      const readingNotes = notes.filter(item => resource.some(source => source.artifact.id === item.resource.artifact.id))
        .map(item => ({ artifactId: item.artifact.id, status: String(item.note.status) }));
      const resolved = unique(observations.map(item => text(item.observation.resolvedId)).filter((item): item is string => item !== null));
      const representations = unique(observations.map(item => item.observation.representation).filter(item => item === "tex" || item === "pdf"));
      const primaryBytes = unique(observations.map(item => count(item.observation.decodedTextBytes)).filter((item): item is number => item !== null));
      const projectionBytes = unique([...resource.map(item => item.record.textBytes), ...directSources.map(item => count(rec(item.content.record).textBytes))]
        .filter((item): item is number => item !== null));
      const cached = observations.map(item => rec(item.observation.cacheProvenance)).filter(proof => proof.schemaVersion === FULL_TEXT_CACHE_SCHEMA
        && isSha(proof.cacheEntrySha256) && proof.resolvedId === requestedId && proof.currentHttpRequests === 0 && proof.scientificReadingReused === false);
      const cacheProof = cached.length && cached.every(item => isDeepStrictEqual(item, cached[0])) ? cached[0] : null;
      const statusCodes = (items: unknown[]) => unique(items.filter((item): item is number => Number.isSafeInteger(item) && Number(item) >= 100 && Number(item) <= 599));
      return { queryId, requestedId, resolvedId: resolved.length === 1 ? resolved[0] : null, acquisitionStatus,
        httpStatuses: statusCodes(observations.flatMap(item => item.observation.cacheProvenance ? [] : [
          ...rows(rec(rec(item.observation.acquisitionReceipt).http).observations).map(value => value.httpStatus),
          ...(Array.isArray(item.observation.httpStatuses) ? item.observation.httpStatuses : []),
        ])),
        ...(cacheProof ? { cacheReuse: { cacheEntrySha256: String(cacheProof.cacheEntrySha256), originalRequestedId: String(cacheProof.originalRequestedId),
          resolvedId: String(cacheProof.resolvedId), currentHttpRequests: 0 as const, scientificReadingReused: false as const,
          originalHttpStatuses: statusCodes(observations.flatMap(item => item.observation.cacheProvenance ? [
            ...rows(rec(rec(item.observation.acquisitionReceipt).http).observations).map(value => value.httpStatus),
            ...(Array.isArray(item.observation.originalHttpStatuses) ? item.observation.originalHttpStatuses : []),
          ] : [])) } } : {}),
        representation: representations.length === 1 ? representations[0] as "tex" | "pdf" : null,
        decodedPrimaryTextBytes: primaryBytes.length === 1 ? primaryBytes[0] : null,
        completeProjectionTextBytes: projectionBytes.length === 1 ? projectionBytes[0] : null,
        sourceAdmission: directSources.length ? "complete_source_recorded" : resource.length ? "resource_descriptor_recorded" : "not_established",
        sourceArtifactIds: unique([...directSources.map(item => item.id), ...resource.map(item => item.artifact.id)]),
        readingStatus: readingNotes.length ? "complete_reading_note_recorded" : resource.length ? "available_not_read" : "not_established",
        readingNotes, observationArtifactIds: unique(observations.map(item => item.artifactId)),
        issues: unique(observations.flatMap(item => strings(item.observation.issues))), limitations: unique(observations.flatMap(item => strings(item.observation.limitations))),
      };
    });
    const blob = validateV4BlobRef(unadmitted.storedOutcomeBlob) ? structuredClone(unadmitted.storedOutcomeBlob) : null;
    facts.operations.push({ receiptArtifactId: artifact.id, receiptSha256: artifact.sha256, stageId: artifact.stageId,
      recordedToolOutcome: text(binding.outcome) ?? "not_established",
      resultAdmission: completeResult ? "complete_result_recorded" : Object.keys(unadmitted).length ? "complete_result_not_admitted" : "not_established",
      contextNonAdmissionReason: text(unadmitted.reason),
      storage: { status: blob ? "immutable_outcome_blob_reference_recorded" : completeResult ? "result_embedded_in_receipt" : "not_established",
        outcomeBlob: blob, serializedResultBytes: completeResult ? Buffer.byteLength(JSON.stringify(result)) : count(unadmitted.resultBytes),
        resultSha256: completeResult ? sha(JSON.stringify(result)) : isSha(unadmitted.resultSha256) ? unadmitted.resultSha256 : null }, queries });
  }
  facts.excludedArtifactIds = unique(facts.excludedArtifactIds);
  return facts;
}

/** Engine appendix is intentionally operational and separate from the author's scientific body. */
export function renderRetrievalOperationalFactsAppendix(facts: RetrievalOperationalFacts): string {
  if (!facts.operations.length && !facts.excludedArtifactIds.length) return "";
  return ["ENGINE RETRIEVAL OPERATIONS APPENDIX — NOT A SCIENTIFIC ASSESSMENT",
    "Mechanical projection of immutable structured records. Acquisition, retained storage, source admission and reading are distinct. An aggregate tool failure does not establish that every paper failed. A source descriptor is not a completed paper read. A recorded reading note is not scientific acceptance or proof of novelty. Blob references below are recorded storage identities, not a fresh disk-integrity check. Byte counts describe different representations, not token counts.",
    ...facts.operations.flatMap(operation => [
      `Receipt ${operation.receiptArtifactId} | SHA-256 ${operation.receiptSha256} | stage ${operation.stageId}`,
      `Recorded tool outcome: ${operation.recordedToolOutcome}; complete result admission: ${operation.resultAdmission}; context reason: ${operation.contextNonAdmissionReason ?? "none recorded"}.`,
      `Storage: ${operation.storage.status}; outcome blob bytes: ${operation.storage.outcomeBlob?.byteLength ?? "not established"}; serialized retrieval-result bytes: ${operation.storage.serializedResultBytes ?? "not established"}. These package sizes are not paper-text sizes.`,
      ...operation.queries.map(query => `Query ${query.queryId}: requested ${query.requestedId}; resolved ${query.resolvedId ?? "not established"}; acquisition=${query.acquisitionStatus}; recorded HTTP status codes=${query.httpStatuses.length ? query.httpStatuses.join(", ") : query.cacheReuse ? "none: zero current HTTP requests (verified cache reuse)" : "not established (not inferred from prose)"}; decoded primary text bytes=${query.decodedPrimaryTextBytes ?? "not established"}; complete reading-projection text bytes=${query.completeProjectionTextBytes ?? "not established"}; source admission=${query.sourceAdmission}; reading=${query.readingStatus}; source artifact IDs=${query.sourceArtifactIds.length ? query.sourceArtifactIds.join(", ") : "none established"}; reading notes=${query.readingNotes.length ? query.readingNotes.map(note => `${note.artifactId} (${note.status})`).join(", ") : "none established"}.${query.cacheReuse ? ` Cached original ${query.cacheReuse.resolvedId}; cache SHA-256 ${query.cacheReuse.cacheEntrySha256}; historical original HTTP status codes=${query.cacheReuse.originalHttpStatuses.join(", ") || "not projected"}; no prior scientific reading or judgment reused.` : ""}`),
    ]),
    ...(facts.excludedArtifactIds.length ? [`Excluded unverified or conflicting receipt artifacts (not interpreted as provider failures): ${facts.excludedArtifactIds.join(", ")}.`] : []),
  ].join("\n\n");
}
