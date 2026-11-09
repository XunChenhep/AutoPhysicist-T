import { isDeepStrictEqual } from "node:util";
import { acquisitionHash } from "./acquisitionHttp.js";
import { parseAcquisitionArxivId } from "./acquisitionMetadata.js";
import { fullTextSourceIdentity, fullTextSourceUrl, matchesFullTextIdentity } from "./fullTextSourceIdentity.js";
import { validateV4BlobRef, type V4BlobRef } from "./blobStore.js";
import { validateStoredLiveFullTextResult, type LiveFullTextResult } from "./liveFullText.js";
import { FULL_TEXT_CACHE_SCHEMA, type FullTextCacheProvenance } from "./fullTextCache.js";
import { fullTextQueries, validateWorkspaceToolReceipts, isWorkspaceFullTextPolicyRecord, workspaceToolReceiptBinding } from "./workspaceToolRequests.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4Session } from "./types.js";
import { FULL_TEXT_READING_ROUTE, validFullTextContextRouting } from "./fullTextContextRouting.js";
import { contributionAllowsDoi, isContributionEvidencePolicyRecord, FULL_TEXT_ACQUISITION_STAGES, fullTextAuthorityKind } from "./contributionEvidencePolicy.js";
import { DATA_SUPPLY_ROUTE, validatedDataSupplyResources } from "./dataSupplyResources.js";
import { PARENT_PRIMARY_REUSE_ROUTE, validatedParentPrimaryResources } from "./parentPrimaryReuse.js";

export const FULL_TEXT_RESOURCE_SCHEMA = "v4-full-text-resource-v1";
export const FULL_TEXT_RESOURCE_INDEX_SCHEMA = "v4-full-text-resource-index-v1";
export interface FullTextResourceFile { fileName: string; text: string }
interface ResourceBinding extends Record<string, unknown> {
  sessionId: string; rootArtifactId: string; rootArtifactSha256: string;
  indexArtifactId: string; libraryPosition: number; contractArtifactId: string; contractArtifactSha256: string;
  claimId?: string; storedOutcomeBlob?: V4BlobRef; resultSha256: string; resultBytes: number; sourceScopeSha256: string;
  queryId: string; requestedId: string; resolvedId: string; dataNeedIds: string[];
}
export interface FullTextResourceRecord extends Record<string, unknown> {
  schemaVersion: typeof FULL_TEXT_RESOURCE_SCHEMA; category: "literature_document"; accessLevel: "full_text";
  readingStatus: "available_not_read"; sourceIdentity: string; sourceUrl: string; title: string; observedAt: string;
  provider: "arxiv" | "inspire"; representation: "tex" | "pdf"; textSha256: string; textBytes: number;
  acquisition: "program_observed" | "injected_test_not_live" | "program_cached"; liveRetrievalByApplication: boolean;
  cacheProvenance?: FullTextCacheProvenance;
  resourceBinding: ResourceBinding; limitations: string[];
}
export interface FullTextResourceRecordInput { requestId: string; artifactId: string; record: Record<string, unknown> }
export interface FullTextResourceRecords { index: FullTextResourceRecordInput; resources: FullTextResourceRecordInput[] }
export interface ValidatedFullTextResource {
  artifact: V4Artifact; record: FullTextResourceRecord; libraryArtifact: V4Artifact;
  files: FullTextResourceFile[]; projectionText: string;
  currentDataSupplyBinding?: { contractArtifactId: string; contractArtifactSha256: string; dataNeedIds: string[] };
}
interface CommonBinding extends Record<string, unknown> {
  sessionId: string; rootArtifactId: string; rootArtifactSha256: string; contractArtifactId: string; contractArtifactSha256: string;
  claimId: string; storedOutcomeBlob: V4BlobRef; resultSha256: string; resultBytes: number; sourceScopeSha256: string;
}
const rec = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const isSha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
// Same scientific-artifact hash domain as the immutable controller, including locale key ordering.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => acquisitionHash(canonical(value));
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
function fail(message: string): never { throw new Error(`Full-text resources: ${message}`); }
function artifactAt(artifacts: readonly V4Artifact[], id: unknown): V4Artifact {
  const matches = artifacts.filter(item => item.id === id);
  if (matches.length !== 1 || !isSha(matches[0].sha256) || hash(matches[0].content) !== matches[0].sha256) fail("missing, duplicate or changed immutable artifact.");
  return matches[0];
}
function engineArtifact(artifacts: readonly V4Artifact[], id: unknown): V4Artifact {
  const artifact = artifactAt(artifacts, id);
  if (artifact.kind !== "external_evidence" || !FULL_TEXT_ACQUISITION_STAGES.includes(artifact.stageId) || artifact.author !== "local_mechanical"
    || artifact.content.schemaVersion !== "v4-external-evidence-v1" || artifact.content.admission !== "engine_observed"
    || !isSha(artifact.content.sourceInputFingerprint)) fail("only exact engine-observed local records are resource authority.");
  return artifact;
}
function contractAt(artifacts: readonly V4Artifact[], id: unknown, stageId: string): V4Artifact {
  const artifact = artifactAt(artifacts, id);
  const kind = fullTextAuthorityKind(stageId);
  const authorityStage = stageId === "novelty_context_check" ? "idea_generation" : stageId === "evidence_synthesis" ? "research_target_contract" : "data_contract";
  if (!kind || artifact.kind !== kind || artifact.stageId !== authorityStage || artifact.id !== `${authorityStage}:${kind}`
    || !["externally_supplied", "simulated_api"].includes(artifact.author)) fail("missing frozen scientific Data Contract identity.");
  return artifact;
}
function contractMatches(contract: V4Artifact, query: string, artifacts: readonly V4Artifact[]): string[] {
  // Early/late comparison literature is bound to the immutable board/target, not invented Data Need IDs.
  if (["idea_board", "research_contract_bundle"].includes(contract.kind)) return [];
  const requested = parseAcquisitionArxivId(query);
  const requirements = Array.isArray(contract.content.requirements) ? contract.content.requirements.map(rec) : [];
  const matches = requirements.filter(requirement => {
    if (requirement.requiredAccess !== "full_text" || typeof requirement.dataNeedId !== "string" || !requirement.dataNeedId) return false;
    const reference = artifacts.filter(item => [item.id, rec(item.content.record).rawSha256].includes(requirement.sourceIdentity as string));
    const candidates = [requirement.sourceIdentity, ...reference.flatMap(item => {
      artifactAt(artifacts, item.id); return [rec(item.content.record).sourceIdentity, rec(item.content.record).sourceUrl];
    })];
    return candidates.some(value => { try {
      const identity = parseAcquisitionArxivId(String(value));
      return requested.baseId.toLowerCase() === identity.baseId.toLowerCase() && (!identity.version || requested.version === identity.version);
    } catch { return false; } });
  }).map(item => item.dataNeedId as string);
  if (!matches.length || new Set(matches).size !== matches.length) fail("query is not bound to unique accepted full-text Data Contract requirements.");
  return matches;
}
function names(sessionId: string, claimId: string, resultSha256: string, position?: number) {
  const key = acquisitionHash(JSON.stringify([sessionId, claimId, resultSha256]));
  const requestId = position === undefined ? `full-text-resource-index:${key}` : `full-text-resource:${key}:${position}`;
  return { requestId, artifactId: `external:${hash(requestId)}` };
}
function linkedRoot(artifacts: readonly V4Artifact[], binding: CommonBinding) {
  if (typeof binding.sessionId !== "string" || !binding.sessionId || typeof binding.claimId !== "string" || !binding.claimId
    || !validateV4BlobRef(binding.storedOutcomeBlob) || !isSha(binding.resultSha256) || !isSha(binding.sourceScopeSha256)
    || !Number.isSafeInteger(binding.resultBytes) || binding.resultBytes < 1) fail("invalid immutable retrieval/blob binding.");
  const root = engineArtifact(artifacts, binding.rootArtifactId), record = rec(root.content.record), unadmitted = rec(record.unadmittedRetrieval);
  const routed = unadmitted.reason === FULL_TEXT_READING_ROUTE;
  const expectedOutcome = routed ? "completed" : "failed";
  const contract = contractAt(artifacts, binding.contractArtifactId, root.stageId);
  if (root.sha256 !== binding.rootArtifactSha256 || contract.sha256 !== binding.contractArtifactSha256
    || record.schemaVersion !== "v4-workspace-tool-receipt-v1" || record.retrievalResult !== undefined || record.rejectedRetrievalResult !== undefined
    || !["complete_followup_context_exceeds_fixed_capacity", "complete_followup_preparation_failed", FULL_TEXT_READING_ROUTE].includes(String(unadmitted.reason))
    || routed && (!validFullTextContextRouting(unadmitted.routingPolicy) || record.error !== undefined)
    || unadmitted.claimId !== binding.claimId || !isDeepStrictEqual(unadmitted.storedOutcomeBlob, binding.storedOutcomeBlob)
    || unadmitted.resultSha256 !== binding.resultSha256 || unadmitted.resultBytes !== binding.resultBytes
    || unadmitted.sourceScopeSha256 !== binding.sourceScopeSha256
    || unadmitted.receiptDownloadUrl !== `/api/v4/workspace/projects/${binding.sessionId}/retrieval-receipts/${encodeURIComponent(binding.claimId)}`)
    fail("library differs from the saved non-admitted root, blob or frozen contract.");
  const source = artifacts.filter(item => item.kind === "source_seed");
  if (source.length !== 1 || artifactAt(artifacts, source[0].id).content.sourceScopeSha256 !== binding.sourceScopeSha256) fail("source scope changed.");
  const tool = rec(record.workspaceToolBinding);
  if (tool.outcome !== expectedOutcome || tool.stageId !== root.stageId || !isSha(tool.inputFingerprint)
    || !isSha(tool.responseSha256) || !isSha(tool.policySha256) || typeof tool.attemptId !== "string" || !tool.attemptId
    || typeof tool.policyArtifactId !== "string") fail("source root has no failed exact full-text request binding.");
  const policy = engineArtifact(artifacts, tool.policyArtifactId);
  if (policy.sha256 !== tool.policySha256 || !(root.stageId === "data_auto_acquisition" ? isWorkspaceFullTextPolicyRecord(policy.content.record)
    : isContributionEvidencePolicyRecord(policy.content.record))) fail("missing original enabled full-text permission receipt.");
  const queries = fullTextQueries(unadmitted.queries, contributionAllowsDoi(policy.content.record));
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: root.stageId, tool: "arxiv_full_text",
    attemptId: tool.attemptId, responseSha256: tool.responseSha256, inputFingerprint: tool.inputFingerprint,
    policyArtifactId: tool.policyArtifactId, policySha256: tool.policySha256, queries };
  validateWorkspaceToolReceipts(pending, expectedOutcome, artifacts, [root.id]);
  for (const query of queries) contractMatches(contract, query.query, artifacts);
  return { root, contract, pending, unadmitted, expectedOutcome };
}
function projectionFiles(text: unknown, record: FullTextResourceRecord): FullTextResourceFile[] {
  if (typeof text !== "string" || acquisitionHash(text) !== record.textSha256 || Buffer.byteLength(text) !== record.textBytes) fail("complete projection bytes/hash changed.");
  const projection = rec(JSON.parse(text as string));
  if (Object.keys(projection).sort().join() !== "files,representation,resolvedId,schemaVersion"
    || projection.schemaVersion !== "v4-full-text-reading-projection-v1" || projection.resolvedId !== record.resourceBinding.resolvedId
    || projection.representation !== record.representation || !Array.isArray(projection.files) || !projection.files.length
    || projection.files.some(value => { const file = rec(value); return Object.keys(file).sort().join() !== "fileName,text" || typeof file.fileName !== "string" || !file.fileName || typeof file.text !== "string"; })
    || new Set(projection.files.map(value => rec(value).fileName)).size !== projection.files.length
    || !projection.files.some(value => String(rec(value).text).trim())) fail("projection must retain every complete primary filename/text boundary.");
  return structuredClone(projection.files) as FullTextResourceFile[];
}

/** Pure, deterministic recovery from a hash-verified saved outcome, never a retry of its HTTP
 * operation. Runtime must append the index then every descriptor through engineObserved=true.
 * The large library is NOT ordinary research context; descriptor access is explicitly not reading. */
export function createFullTextResourceRecords(input: { session: V4Session; storedOutcome: unknown; claimId: string; blobRef: V4BlobRef }): FullTextResourceRecords {
  const { session, claimId, blobRef } = input, stored = rec(input.storedOutcome), nonAdmission = rec(stored.contextNonAdmission);
  const routed = nonAdmission.code === FULL_TEXT_READING_ROUTE;
  const expectedOutcome = routed ? "completed" : "failed";
  validateStoredLiveFullTextResult(stored.retrievalResult);
  const result = stored.retrievalResult as LiveFullTextResult, serialized = JSON.stringify(input.storedOutcome);
  if (!validateV4BlobRef(blobRef) || acquisitionHash(serialized) !== blobRef.sha256 || Buffer.byteLength(serialized) !== blobRef.byteLength
    || stored.schemaVersion !== "v4-workspace-tool-recorded-outcome-v1" || stored.outcome !== expectedOutcome || stored.rejectedRetrievalResult !== undefined
    || routed && (!validFullTextContextRouting(nonAdmission.routingPolicy)
      || rec(nonAdmission.routingPolicy).sourceCount !== result.evidenceRecords.length
      || rec(nonAdmission.routingPolicy).primaryTextBytes !== result.evidenceRecords.reduce((sum, item) => sum + item.textBytes, 0))
    || nonAdmission.resultSha256 !== acquisitionHash(JSON.stringify(result)) || nonAdmission.resultBytes !== bytes(result)
    || typeof nonAdmission.reason !== "string" || !nonAdmission.reason || result.evidenceRecords.length === 0) fail("saved outcome is not the complete hash-bound context non-admission.");
  const roots = session.artifacts.filter(item => rec(rec(item.content.record).unadmittedRetrieval).claimId === claimId);
  const contracts = session.artifacts.filter(item => item.kind === fullTextAuthorityKind(session.stageId));
  const authorityState = contracts.length === 1 ? session.stages[contracts[0].stageId] : undefined;
  if (roots.length !== 1 || roots[0].stageId !== session.stageId || contracts.length !== 1 || authorityState?.status !== "accepted"
    || !authorityState.acceptedArtifactIds.includes(contracts[0].id)) fail("one saved root and accepted frozen Data Contract or contribution authority are required.");
  const common: CommonBinding = { sessionId: session.id, rootArtifactId: roots[0].id, rootArtifactSha256: roots[0].sha256,
    contractArtifactId: contracts[0].id, contractArtifactSha256: contracts[0].sha256, claimId, storedOutcomeBlob: structuredClone(blobRef),
    resultSha256: nonAdmission.resultSha256 as string, resultBytes: nonAdmission.resultBytes as number, sourceScopeSha256: result.receipt.sourceScopeSha256 };
  const linked = linkedRoot(session.artifacts, common), pending = linked.pending;
  if (!isDeepStrictEqual(stored.pending, pending) || stored.sourceScopeSha256 !== common.sourceScopeSha256
    || !isDeepStrictEqual(result.receipt.queries, pending.queries) || nonAdmission.code !== linked.unadmitted.reason
    || rec(linked.root.content.record)[routed ? "contextRoutingReason" : "error"] !== nonAdmission.reason
    || routed && !isDeepStrictEqual(linked.unadmitted.routingPolicy, nonAdmission.routingPolicy)
    || !isDeepStrictEqual(rec(linked.root.content.record).workspaceToolBinding, workspaceToolReceiptBinding(pending, expectedOutcome))) fail("stored result no longer matches its authored request and saved outcome.");
  const attempts = session.attempts.filter(item => item.id === pending.attemptId), completion = attempts[0]?.workspaceToolCompletion;
  if (attempts.length !== 1 || attempts[0].stageId !== pending.stageId || attempts[0].inputFingerprint !== pending.inputFingerprint
    || attempts[0].status !== "tool_requested" || attempts[0].responseSha256 !== pending.responseSha256
    || completion?.outcome !== expectedOutcome || !isDeepStrictEqual(completion.receiptArtifactIds, [linked.root.id])
    || completion.payloadSha256 !== hash({ attemptId: pending.attemptId, responseSha256: pending.responseSha256, receiptArtifactIds: [linked.root.id], outcome: expectedOutcome }))
    fail("original completed tool attempt is not the resource authority.");
  const indexIdentity = names(session.id, claimId, common.resultSha256);
  const resources = result.evidenceRecords.map((source, position) => {
    const original = source.receiptBinding, requested = fullTextSourceIdentity(source.provider, original.requestedId);
    const record: FullTextResourceRecord = { schemaVersion: FULL_TEXT_RESOURCE_SCHEMA, category: "literature_document", accessLevel: "full_text",
      readingStatus: "available_not_read", sourceIdentity: requested.baseId, sourceUrl: source.sourceUrl, title: source.title, observedAt: source.observedAt,
      provider: source.provider, representation: source.representation, textSha256: source.textSha256, textBytes: source.textBytes,
      acquisition: source.acquisition, liveRetrievalByApplication: source.liveRetrievalByApplication,
      ...(source.cacheProvenance ? { cacheProvenance: structuredClone(source.cacheProvenance) } : {}),
      resourceBinding: { ...structuredClone(common), indexArtifactId: indexIdentity.artifactId, libraryPosition: position,
        queryId: original.queryId, requestedId: original.requestedId, resolvedId: original.resolvedId,
        dataNeedIds: contractMatches(linked.contract, original.requestedId, session.artifacts) },
      limitations: [...source.limitations, "This complete descriptor declares available full text, not that an API has read it. Scientific use requires a separately recorded complete source-reading handoff.",
        "All primary source file texts remain in the immutable linked library. Original binary/archive bytes remain only in the existing saved outcome blob; no source programs are executed."] };
    return { ...names(session.id, claimId, common.resultSha256, position), record };
  });
  const index = { ...indexIdentity, record: { schemaVersion: FULL_TEXT_RESOURCE_INDEX_SCHEMA, category: "supporting_document", accessLevel: "supporting_material",
    title: "Complete retrieved full-text library (available; not scientifically read)", readingStatus: "available_not_read", libraryBinding: common,
    receiptMetadata: { ...structuredClone(result.receipt), observations: result.receipt.observations.map(({ acquisitionReceipt: _raw, ...metadata }) => { void _raw; return structuredClone(metadata); }) },
    resources: resources.map((resource, position) => ({ artifactId: resource.artifactId, recordSha256: hash(resource.record),
      textSha256: result.evidenceRecords[position].textSha256, textBytes: result.evidenceRecords[position].textBytes, text: result.evidenceRecords[position].text })),
    notice: "Complete primary textual projections, not scientific summaries. This whole library is not selected as ordinary research context. Reading packets disclose exact source-file coverage; descriptor reads alone never count as full-text reading. Binary originals are retained in the bound original blob, without duplicating them here." } };
  return structuredClone({ index, resources });
}

/** Syntactic identification only. Consumers requiring authority must use validatedFullTextResources. */
export function isFullTextResourceArtifact(artifact: V4Artifact): boolean {
  return artifact.kind === "external_evidence" && rec(artifact.content.record).schemaVersion === FULL_TEXT_RESOURCE_SCHEMA;
}

/** Fail closed for each complete library; operator lookalikes, missing descriptors and changed
 * identity/hash/projection chains never become available source-reading capabilities. */
export function validatedFullTextResources(artifacts: readonly V4Artifact[]): ValidatedFullTextResource[] {
  const validated: ValidatedFullTextResource[] = [...validatedDataSupplyResources(artifacts), ...validatedParentPrimaryResources(artifacts)];
  for (const candidate of artifacts.filter(item => rec(item.content.record).schemaVersion === FULL_TEXT_RESOURCE_INDEX_SCHEMA)) {
    if ([DATA_SUPPLY_ROUTE, PARENT_PRIMARY_REUSE_ROUTE].includes(String(rec(rec(candidate.content.record).libraryBinding).route))) continue;
    try {
      const libraryArtifact = engineArtifact(artifacts, candidate.id), library = rec(libraryArtifact.content.record), common = rec(library.libraryBinding) as CommonBinding;
      const linked = linkedRoot(artifacts, common), expectedIndex = names(common.sessionId, common.claimId, common.resultSha256);
      const metadata = rec(library.receiptMetadata), queries = fullTextQueries(metadata.queries, linked.pending.queries.some(query => query.provider === "inspire"));
      if (candidate.id !== expectedIndex.artifactId || candidate.stageId !== linked.root.stageId || library.category !== "supporting_document" || library.accessLevel !== "supporting_material"
        || library.readingStatus !== "available_not_read" || !isDeepStrictEqual(queries, linked.pending.queries)
        || metadata.schemaVersion !== (queries.some(query => query.provider === "inspire") ? "v4-live-full-text-receipt-v2" : "v4-live-full-text-receipt-v1") || metadata.planSha256 !== acquisitionHash(JSON.stringify(queries))
        || metadata.sourceScopeSha256 !== common.sourceScopeSha256 || !["live", "injected_test"].includes(String(metadata.transportMode))
        || !Array.isArray(metadata.observations) || metadata.observations.length !== queries.length
        || !Array.isArray(library.resources) || !library.resources.length || library.resources.length > queries.length) fail("changed library identity or complete inventory.");
      const acquired = metadata.observations.map(rec).filter(item => item.status === "acquired");
      const descriptors = artifacts.filter(item => isFullTextResourceArtifact(item) && rec(rec(item.content.record).resourceBinding).indexArtifactId === candidate.id);
      if (acquired.length !== library.resources.length || descriptors.length !== library.resources.length) fail("library inventory is incomplete or contains injected descriptors.");
      const group: ValidatedFullTextResource[] = [];
      for (const [position, raw] of library.resources.entries()) {
        const entry = rec(raw), artifact = engineArtifact(artifacts, entry.artifactId), record = rec(artifact.content.record) as FullTextResourceRecord;
        const binding = rec(record.resourceBinding) as ResourceBinding, query = queries.find(item => item.id === binding.queryId);
        if (!query) fail("descriptor query is absent from its exact permitted plan.");
        const observation = acquired[position], requested = fullTextSourceIdentity(query.provider, String(binding.requestedId)), resolved = fullTextSourceIdentity(query.provider, String(binding.resolvedId));
        const expectedBinding = { ...common, indexArtifactId: candidate.id, libraryPosition: position, queryId: binding.queryId,
          requestedId: binding.requestedId, resolvedId: binding.resolvedId, dataNeedIds: contractMatches(linked.contract, requested.id, artifacts) };
        if (artifact.id !== names(common.sessionId, common.claimId, common.resultSha256, position).artifactId || artifact.stageId !== linked.root.stageId
          || entry.recordSha256 !== hash(record) || record.schemaVersion !== FULL_TEXT_RESOURCE_SCHEMA || record.category !== "literature_document"
          || record.accessLevel !== "full_text" || record.readingStatus !== "available_not_read" || record.text !== undefined || record.contentBase64 !== undefined
          || record.provider !== query.provider || !isDeepStrictEqual(binding, expectedBinding) || query.query !== requested.id
          || !matchesFullTextIdentity(requested.id, query.provider, requested.id, resolved.id)
          || record.sourceIdentity !== requested.baseId || record.sourceUrl !== fullTextSourceUrl(query.provider, resolved.id)
          || observation.queryId !== query.id || observation.requestedId !== requested.id || observation.resolvedId !== resolved.id
          || !["tex", "pdf"].includes(record.representation) || record.representation !== observation.representation
          || entry.textSha256 !== record.textSha256 || entry.textBytes !== record.textBytes
          || !isDeepStrictEqual(record.cacheProvenance, observation.cacheProvenance)
          || record.liveRetrievalByApplication !== (!observation.cacheProvenance && metadata.transportMode === "live" && Number(metadata.dispatchedRequests) > 0)
          || record.acquisition !== (observation.cacheProvenance ? "program_cached" : record.liveRetrievalByApplication ? "program_observed" : "injected_test_not_live")) fail("descriptor metadata, source identity or complete-text binding changed.");
        if (record.cacheProvenance && (record.cacheProvenance.schemaVersion !== FULL_TEXT_CACHE_SCHEMA || record.provider !== "arxiv"
          || record.cacheProvenance.currentHttpRequests !== 0 || record.cacheProvenance.scientificReadingReused !== false
          || record.cacheProvenance.resolvedId !== requested.id || requested.id !== resolved.id || !requested.version
          || record.cacheProvenance.textSha256 !== record.textSha256 || !isSha(record.cacheProvenance.cacheEntrySha256)))
          fail("cache descriptor lost exact-version provenance or claimed prior scientific reading.");
        const files = projectionFiles(entry.text, record);
        group.push({ artifact, record, libraryArtifact, files, projectionText: entry.text as string });
      }
      validated.push(...group);
    } catch { /* Invalid or incompletely appended libraries supply no resource-reading authority. */ }
  }
  return validated;
}

/** An ordinary request can read this whole small record without falsely declaring a full-text read. */
export function descriptor(resource: ValidatedFullTextResource): FullTextResourceRecord { return structuredClone(resource.record); }

/** Reuse an earlier comparison without rewriting its original board binding or inventing old Data Need IDs.
 * Callers must obtain resource through validatedFullTextResources and separately check actual reading/usability. */
export function resourceMatchesDataRequirement(resource: ValidatedFullTextResource, dataNeedId: string,
  requirement: Record<string, unknown> | undefined, contract: V4Artifact | undefined): boolean {
  if (!contract || contract.kind !== "data_contract" || requirement?.dataNeedId !== dataNeedId || requirement.requiredAccess !== "full_text") return false;
  const binding = resource.currentDataSupplyBinding ?? resource.record.resourceBinding;
  if (binding.contractArtifactId === contract.id && binding.contractArtifactSha256 === contract.sha256 && binding.dataNeedIds.includes(dataNeedId)) return true;
  if (resource.artifact.stageId !== "novelty_context_check") return false;
  try {
    return matchesFullTextIdentity(requirement.sourceIdentity, resource.record.provider,
      resource.record.resourceBinding.requestedId, resource.record.resourceBinding.resolvedId);
  } catch { return false; }
}

/** Complete primary files only, preserving empty files and exact Unicode/newline/math text. */
export function readResourceFiles(resource: ValidatedFullTextResource): FullTextResourceFile[] {
  return projectionFiles(resource.projectionText, resource.record);
}
