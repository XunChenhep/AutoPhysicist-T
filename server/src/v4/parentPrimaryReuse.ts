import { isDeepStrictEqual } from "node:util";
import { acquisitionHash as sha } from "./acquisitionHttp.js";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { fingerprintForSession } from "./contract.js";
import { hasDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentPolicy.js";
import { dataSupplyPolicyForAttempt, hasDataSupplyPolicy } from "./dataSupplyPolicy.js";
import { validateV4BlobRef, V4_BLOB_DEFAULT_LIMITS } from "./blobStore.js";
import { validateForkedCheckpointSources } from "./forkedCheckpoint.js";
import { directDataSupplyResourceRecords, validatedDataSupplyResources, validatedDirectDataSupplyRoot, validateDirectDataSupplyAttempt, type DirectDataSupplyAttempt } from "./dataSupplyResources.js";
import { fullTextSourceIdentity, matchesFullTextIdentity } from "./fullTextSourceIdentity.js";
import { MANUAL_RESEARCH_EVIDENCE_COUNT } from "./manualResearchPolicy.js";
import type { FullTextResourceRecord, FullTextResourceRecordInput, ValidatedFullTextResource } from "./fullTextResources.js";
import type { V4Artifact, V4Session } from "./types.js";
import type { V4WorkspaceRetrievalClaim } from "./workspaceProjects.js";

export const PARENT_PRIMARY_REUSE_ROUTE = "parent_primary_reuse";
export const PARENT_PRIMARY_REUSE_MANIFEST_KIND = "parent_primary_reuse_manifest";
export const PARENT_PRIMARY_REUSE_BINDING_SCHEMA = "v4-parent-primary-data-binding-v1";
export const PARENT_PRIMARY_REUSE_POLICY = Object.freeze(WORKFLOW_DEFINITION.parentPrimaryReusePolicy);
export const PARENT_PRIMARY_REUSE_BINDING = Object.freeze({ version: PARENT_PRIMARY_REUSE_POLICY.version, sha256: sha(JSON.stringify(PARENT_PRIMARY_REUSE_POLICY)) });
const RESOURCE = "v4-full-text-resource-v1", INDEX = "v4-full-text-resource-index-v1", MANIFEST = "v4-parent-primary-reuse-manifest-v1";
const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const isSha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const keys = (value: object, expected: readonly string[]) => Object.keys(value).sort().join() === [...expected].sort().join();
function canonical(value: unknown): string {
  return Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : value && typeof value === "object"
    ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}` : JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => sha(canonical(value));
function fail(message: string): never { throw new Error(`Parent primary reuse: ${message}`); }
export interface ParentPrimaryReuseInput {
  expectedRevision: number; requestId: string; sourceSessionId: string; sourceRevision: number; sourceSnapshotSha256: string; sourceArtifactIds: string[];
}
export interface ParentPrimaryReceipt { claim: V4WorkspaceRetrievalClaim; outcomeJson: string }
interface SourceBinding { sourceSessionId: string; sourceRevision: number; sourceSnapshotSha256: string }
interface ClosureGroup extends ParentPrimaryReceipt {
  artifacts: V4Artifact[]; rootArtifactId: string; libraryArtifactId: string;
  attempt: DirectDataSupplyAttempt & { response: string | null }; attemptSource: SourceBinding;
}
interface Closure { schemaVersion: "v4-parent-primary-original-closure-v1"; groups: ClosureGroup[] }
const sourceBinding = (session: V4Session): SourceBinding => ({ sourceSessionId: session.id, sourceRevision: session.revision, sourceSnapshotSha256: sha(JSON.stringify(session)) });
function inputValue(value: ParentPrimaryReuseInput): ParentPrimaryReuseInput {
  if (!value || !keys(value, ["expectedRevision", "requestId", "sourceSessionId", "sourceRevision", "sourceSnapshotSha256", "sourceArtifactIds"])
    || !Number.isSafeInteger(value.expectedRevision) || value.expectedRevision < 0 || !text(value.requestId) || value.requestId.length > 160
    || !text(value.sourceSessionId) || value.sourceSessionId.length > 160 || !Number.isSafeInteger(value.sourceRevision) || value.sourceRevision < 0
    || !isSha(value.sourceSnapshotSha256) || !Array.isArray(value.sourceArtifactIds) || !value.sourceArtifactIds.length
    || value.sourceArtifactIds.length > PARENT_PRIMARY_REUSE_POLICY.maximumResources || value.sourceArtifactIds.some(id => !text(id) || id.length > 512)
    || new Set(value.sourceArtifactIds).size !== value.sourceArtifactIds.length) fail("requires the exact child revision, direct parent snapshot and 1-16 unique original source artifact IDs.");
  return structuredClone(value);
}
function artifactAt(artifacts: readonly V4Artifact[], id: unknown, engine = false): V4Artifact {
  const found = artifacts.filter(a => a.id === id), artifact = found[0];
  if (found.length !== 1 || !isSha(artifact.sha256) || artifact.sha256 !== hash(artifact.content)) fail("missing, duplicate or changed immutable artifact.");
  if (engine && (artifact.kind !== "external_evidence" || artifact.author !== "local_mechanical" || artifact.content.schemaVersion !== "v4-external-evidence-v1"
    || artifact.content.admission !== "engine_observed" || !isSha(artifact.content.sourceInputFingerprint))) fail("only native engine records can provide primary resources.");
  return artifact;
}
function contractAt(artifacts: readonly V4Artifact[]): V4Artifact {
  const artifact = artifactAt(artifacts, "data_contract:data_contract");
  if (artifact.kind !== "data_contract" || artifact.stageId !== "data_contract" || !["externally_supplied", "simulated_api"].includes(artifact.author)
    || !Array.isArray(artifact.content.requirements) || artifacts.filter(a => a.kind === "data_contract").length !== 1) fail("one exact Data Contract is required.");
  return artifact;
}
function checkedReceipt(group: ClosureGroup, linked: ReturnType<typeof validatedDirectDataSupplyRoot>): void {
  const { claim, outcomeJson } = group;
  if (!claim || claim.state !== "recorded" || !validateV4BlobRef(claim.receipt) || typeof outcomeJson !== "string"
    || sha(outcomeJson) !== claim.receipt.sha256 || Buffer.byteLength(outcomeJson) !== claim.receipt.byteLength
    || claim.id !== `tool:${sha(`${linked.pending.attemptId}\0${linked.pending.responseSha256}`)}`
    || !isDeepStrictEqual(claim.workspaceTool, linked.pending) || claim.checkpointFingerprint !== linked.pending.inputFingerprint
    || claim.sourceScopeSha256 !== linked.result.receipt.sourceScopeSha256) fail("recorded claim, raw outcome bytes or original request binding changed.");
  const stored = rec(JSON.parse(outcomeJson));
  if (stored.schemaVersion !== "v4-workspace-tool-recorded-outcome-v1" || stored.outcome !== "completed" || stored.error !== undefined
    || stored.contextNonAdmission !== undefined || stored.rejectedRetrievalResult !== undefined || !isDeepStrictEqual(stored.pending, linked.pending)
    || stored.sourceScopeSha256 !== claim.sourceScopeSha256 || !isDeepStrictEqual(stored.retrievalResult, linked.result))
    fail("only the exact completed direct acquisition outcome may be reused.");
}
function validateGroup(group: ClosureGroup) {
  if (!group || !keys(group, ["artifacts", "rootArtifactId", "libraryArtifactId", "attempt", "attemptSource", "claim", "outcomeJson"])
    || !Array.isArray(group.artifacts) || !group.artifacts.length || group.artifacts.some(a => a.kind === "full_text_reading_note")
    || new Set(group.artifacts.map(a => a.id)).size !== group.artifacts.length) fail("original closure must contain unique originals and no historical reading notes.");
  group.artifacts.forEach(a => artifactAt(group.artifacts, a.id));
  const linked = validatedDirectDataSupplyRoot(group.artifacts, group.rootArtifactId), contract = contractAt(group.artifacts);
  if (!group.attempt || !keys(group.attempt, ["id", "stageId", "status", "inputFingerprint", "response", "responseSha256", "workspaceToolCompletion"]))
    fail("attempt provenance must retain only the exact retrieval request and completion, not historical prompts or reading.");
  validateDirectDataSupplyAttempt(linked, [group.attempt]); checkedReceipt(group, linked);
  if (typeof group.attempt.response !== "string" || sha(group.attempt.response) !== linked.pending.responseSha256) fail("original author's recorded retrieval request changed.");
  if (!group.attemptSource || !keys(group.attemptSource, ["sourceSessionId", "sourceRevision", "sourceSnapshotSha256"])
    || !text(group.attemptSource.sourceSessionId) || !Number.isSafeInteger(group.attemptSource.sourceRevision) || group.attemptSource.sourceRevision < 0
    || !isSha(group.attemptSource.sourceSnapshotSha256)) fail("original completed attempt lost its frozen owning ancestor.");
  const library = artifactAt(group.artifacts, group.libraryArtifactId, true), binding = rec(rec(library.content.record).libraryBinding);
  const expected = directDataSupplyResourceRecords(group.artifacts, String(binding.sessionId ?? ""), binding.dataSupplyPolicy, contract, linked,
    binding.inheritedFrom as Parameters<typeof directDataSupplyResourceRecords>[5]);
  if (!expected || library.stageId !== "data_auto_acquisition" || library.id !== expected.index.artifactId || !isDeepStrictEqual(library.content.record, expected.index.record))
    fail("historical supply no longer binds the unchanged original Data Contract.");
  for (const item of expected.resources) {
    const descriptor = artifactAt(group.artifacts, item.artifactId, true);
    if (descriptor.stageId !== "data_auto_acquisition" || !isDeepStrictEqual(descriptor.content.record, item.record)) fail("historical descriptor or source version changed.");
  }
  const required = new Set([linked.root.id, linked.pending.policyArtifactId, contract.id, library.id, ...linked.receiptArtifactIds,
    ...expected.resources.map(r => r.artifactId), ...group.artifacts.filter(a => a.kind === "source_seed").map(a => a.id),
    ...(contract.content.requirements as unknown[]).map(rec).flatMap(r => group.artifacts.some(a => a.id === r.sourceIdentity) ? [String(r.sourceIdentity)] : [])]);
  if (group.artifacts.some(a => !required.has(a.id))) fail("closure contains unrelated historical records.");
  return { linked, contract, library, expected };
}
/** Runtime uses this bounded plan to load actual parent/child recorded claims and child-owned blobs. */
export function parentPrimaryReuseClaimIds(parent: V4Session, sourceArtifactIds: readonly string[]): string[] {
  if (!Array.isArray(sourceArtifactIds) || !sourceArtifactIds.length || sourceArtifactIds.length > PARENT_PRIMARY_REUSE_POLICY.maximumResources) fail("invalid source selection.");
  return [...new Set(sourceArtifactIds.map(id => {
    const source = artifactAt(parent.artifacts, id, true), record = rec(source.content.record), binding = rec(record.workspaceToolBinding);
    if (record.schemaVersion !== "v4-program-evidence-record-v1" || record.category !== "literature_document" || record.accessLevel !== "full_text"
      || !text(binding.attemptId) || !isSha(binding.responseSha256)) fail("selection must name an actual directly acquired primary source.");
    return `tool:${sha(`${binding.attemptId}\0${binding.responseSha256}`)}`;
  }))];
}
function identities(sessionId: string, input: ParentPrimaryReuseInput) {
  const key = hash([sessionId, input.requestId]);
  return { manifestId: `parent-primary:manifest:${key}`, libraryId: `parent-primary:library:${key}`,
    resourceId: (sourceId: string) => `parent-primary:resource:${hash([key, sourceId])}` };
}
function engine(id: string, stageId: string, fingerprint: string, record: Record<string, unknown>): V4Artifact {
  const content = { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: fingerprint, record };
  return { id, stageId, kind: "external_evidence", author: "local_mechanical", content, sha256: hash(content) };
}
function records(sessionId: string, stageId: string, fingerprint: string, input: ParentPrimaryReuseInput, originalClosureJson: string): V4Artifact[] {
  if (Buffer.byteLength(originalClosureJson) > PARENT_PRIMARY_REUSE_POLICY.maximumOriginalBytes) fail("complete original closure exceeds its fixed byte allowance.");
  const closure = JSON.parse(originalClosureJson) as Closure;
  if (!closure || !keys(closure, ["schemaVersion", "groups"]) || closure.schemaVersion !== "v4-parent-primary-original-closure-v1"
    || !Array.isArray(closure.groups) || !closure.groups.length || closure.groups.length > input.sourceArtifactIds.length) fail("invalid complete primary closure.");
  const groups = closure.groups.map(group => ({ group, ...validateGroup(group) }));
  if (new Set(groups.map(g => g.linked.root.id)).size !== groups.length || new Set(groups.map(g => g.group.claim.id)).size !== groups.length) fail("duplicate acquisition closure.");
  const names = identities(sessionId, input), exactIdentities = new Set<string>(), usedGroups = new Set<string>();
  const resources = input.sourceArtifactIds.map((sourceId, position) => {
    const found = groups.flatMap(g => g.linked.sources.filter(s => s.id === sourceId).map(source => ({ ...g, source })));
    if (found.length !== 1) fail("each selected original must have one complete acquisition closure.");
    const { group, linked, source } = found[0], original = rec(source.content.record), originalBinding = rec(original.receiptBinding);
    const identity = fullTextSourceIdentity(original.provider as "arxiv" | "inspire", String(originalBinding.resolvedId));
    const key = `${original.provider}:${identity.baseId.toLowerCase()}`;
    if (exactIdentities.has(key)) fail("selected originals contain conflicting or duplicate source identities.");
    exactIdentities.add(key); usedGroups.add(linked.root.id);
    const record: FullTextResourceRecord = { schemaVersion: RESOURCE, category: "literature_document", accessLevel: "full_text", readingStatus: "available_not_read",
      sourceIdentity: identity.id, sourceUrl: String(original.sourceUrl), title: String(original.title), observedAt: String(original.observedAt),
      provider: original.provider as FullTextResourceRecord["provider"], representation: original.representation as FullTextResourceRecord["representation"],
      textSha256: String(original.textSha256), textBytes: Number(original.textBytes), acquisition: original.acquisition as FullTextResourceRecord["acquisition"],
      liveRetrievalByApplication: original.liveRetrievalByApplication === true,
      ...(original.cacheProvenance ? { cacheProvenance: structuredClone(original.cacheProvenance) as FullTextResourceRecord["cacheProvenance"] } : {}),
      resourceBinding: { route: PARENT_PRIMARY_REUSE_ROUTE, policy: { ...PARENT_PRIMARY_REUSE_BINDING }, sessionId, manifestId: names.manifestId,
        indexArtifactId: names.libraryId, libraryPosition: position, originalClosureSha256: sha(originalClosureJson), rootArtifactId: linked.root.id,
        rootArtifactSha256: linked.root.sha256, sourceArtifactId: source.id, sourceArtifactSha256: source.sha256,
        contractArtifactId: "", contractArtifactSha256: "", dataNeedIds: [], claimId: group.claim.id, storedOutcomeBlob: structuredClone(group.claim.receipt!),
        resultSha256: sha(JSON.stringify(linked.result)), resultBytes: Buffer.byteLength(JSON.stringify(linked.result)), sourceScopeSha256: linked.result.receipt.sourceScopeSha256,
        queryId: String(originalBinding.queryId), requestedId: String(originalBinding.requestedId), resolvedId: String(originalBinding.resolvedId) },
      limitations: [...original.limitations as string[], "Exact primary bytes acquired by the recorded parent are available, not read in this child. No new retrieval operation was performed or charged.",
        "Historical Data Contract and reading statements confer no current supply, reading or scientific acceptance. Current accepted Data Contract binding and a complete current reading note are separately required."] };
    return engine(names.resourceId(sourceId), stageId, fingerprint, record);
  });
  if (usedGroups.size !== groups.length) fail("unselected original acquisition closure.");
  const source = { sourceSessionId: input.sourceSessionId, sourceRevision: input.sourceRevision, sourceSnapshotSha256: input.sourceSnapshotSha256 };
  const library = engine(names.libraryId, stageId, fingerprint, { schemaVersion: INDEX, category: "supporting_document", accessLevel: "supporting_material",
    title: "Exact parent primary resources; available, not read", readingStatus: "available_not_read",
    libraryBinding: { route: PARENT_PRIMARY_REUSE_ROUTE, policy: { ...PARENT_PRIMARY_REUSE_BINDING }, sessionId, manifestId: names.manifestId, source },
    originalClosureJson, originalClosureSha256: sha(originalClosureJson), originalClosureBytes: Buffer.byteLength(originalClosureJson),
    resources: resources.map(a => ({ artifactId: a.id, recordSha256: hash(a.content.record) })),
    notice: "Complete original bytes and historical provenance remain immutable inside this bank. This bank is excluded from ordinary scientific context; only explicit full-text reading packets expose the primary source files. No old reading or accepted science is imported." });
  if (Buffer.byteLength(JSON.stringify(library.content)) > V4_BLOB_DEFAULT_LIMITS.maxBlobBytes) fail("the complete primary bank exceeds the immutable artifact blob allowance.");
  const content = { schemaVersion: MANIFEST, policy: { ...PARENT_PRIMARY_REUSE_BINDING }, sessionId, admissionFingerprint: fingerprint, request: input, source,
    selected: resources.map((a, i) => ({ artifactId: a.id, artifactSha256: a.sha256, parentArtifactId: input.sourceArtifactIds[i], parentArtifactSha256: rec(rec(a.content.record).resourceBinding).sourceArtifactSha256 })),
    libraries: [{ artifactId: library.id, artifactSha256: library.sha256 }], currentReadingGranted: false, scientificAcceptanceGranted: false, retrievalAllowanceConsumed: 0 };
  return [{ id: names.manifestId, stageId, kind: PARENT_PRIMARY_REUSE_MANIFEST_KIND, author: "local_mechanical", content, sha256: hash(content) }, library, ...resources];
}
function existingBanks(artifacts: readonly V4Artifact[]) { return artifacts.filter(a => a.kind === PARENT_PRIMARY_REUSE_MANIFEST_KIND); }
function checkedBanks(value: V4Session | readonly V4Artifact[]) {
  const session = Array.isArray(value) ? undefined : value as V4Session, artifacts = session?.artifacts ?? value as readonly V4Artifact[];
  const manifests = existingBanks(artifacts), related = artifacts.filter(a => a.id.startsWith("parent-primary:")
    || rec(rec(a.content.record).resourceBinding).route === PARENT_PRIMARY_REUSE_ROUTE || rec(rec(a.content.record).libraryBinding).route === PARENT_PRIMARY_REUSE_ROUTE);
  if (manifests.length > 1 || !manifests.length && related.length) fail("one complete native parent resource manifest is required.");
  if (!manifests.length) return { artifacts, manifest: undefined, resources: [] as ValidatedFullTextResource[] };
  const manifest = artifactAt(artifacts, manifests[0].id), body = manifest.content, input = inputValue(body.request as ParentPrimaryReuseInput);
  if (manifest.author !== "local_mechanical" || body.schemaVersion !== MANIFEST || !text(body.sessionId) || !isSha(body.admissionFingerprint)
    || session && session.id !== body.sessionId || !(PARENT_PRIMARY_REUSE_POLICY.admissionStages as readonly string[]).includes(manifest.stageId)) fail("manifest is not owned by this native child.");
  const origin = artifactAt(artifacts, "forked-checkpoint:origin"), lineage = origin.content;
  if (origin.kind !== "forked_checkpoint_record" || origin.author !== "local_mechanical" || lineage.sourceSessionId !== input.sourceSessionId
    || lineage.sourceRevision !== input.sourceRevision || lineage.sourceSnapshotSha256 !== input.sourceSnapshotSha256
    || lineage.startStageId !== manifest.stageId || origin.stageId !== manifest.stageId) fail("resource bank differs from its exact direct-parent fork provenance.");
  const names = identities(body.sessionId, input), library = artifactAt(artifacts, names.libraryId, true), json = rec(library.content.record).originalClosureJson;
  if (typeof json !== "string") fail("bank lost complete original closure.");
  const expected = records(body.sessionId, manifest.stageId, body.admissionFingerprint, input, json);
  for (const item of expected) if (!isDeepStrictEqual(artifactAt(artifacts, item.id), item)) fail("bank, descriptor or manifest changed.");
  if (related.length !== expected.length) fail("extra or missing parent primary record.");
  const seed = artifacts.filter(a => a.kind === "source_seed");
  if (seed.length !== 1) fail("one unchanged child source scope is required.");
  const scope = artifactAt(artifacts, seed[0].id).content.sourceScopeSha256;
  const closure = JSON.parse(json) as Closure, resources = expected.slice(2).map(expectedResource => {
    const artifact = artifactAt(artifacts, expectedResource.id, true), record = structuredClone(artifact.content.record) as FullTextResourceRecord;
    if (record.resourceBinding.sourceScopeSha256 !== scope) fail("parent primary source scope differs from child seed.");
    const originals = closure.groups.filter(g => g.rootArtifactId === record.resourceBinding.rootArtifactId).flatMap(g => g.artifacts).filter(a => a.id === record.resourceBinding.sourceArtifactId);
    if (originals.length !== 1) fail("original source is ambiguous across closures.");
    const projectionText = String(rec(originals[0].content.record).text), projection = JSON.parse(projectionText);
    return { artifact, record, libraryArtifact: library, projectionText, files: structuredClone(projection.files) } as ValidatedFullTextResource;
  });
  return { artifacts, manifest, resources };
}
function matchedNeeds(resource: ValidatedFullTextResource, contract: V4Artifact): string[] {
  const binding = resource.record.resourceBinding, requirements = (contract.content.requirements as unknown[]).map(rec);
  const ids = requirements.map(r => r.dataNeedId);
  if (ids.some(id => !text(id)) || new Set(ids).size !== ids.length) fail("current Data Contract input identities are ambiguous.");
  const closure = JSON.parse(String(rec(resource.libraryArtifact.content.record).originalClosureJson)) as Closure;
  const source = closure.groups.find(g => g.rootArtifactId === binding.rootArtifactId)!.artifacts.find(a => a.id === binding.sourceArtifactId)!;
  return requirements.filter(r => r.requiredAccess === "full_text" && ([resource.artifact.id, binding.sourceArtifactId, rec(source.content.record).rawSha256].includes(r.sourceIdentity as string)
    || matchesFullTextIdentity(r.sourceIdentity, resource.record.provider, binding.requestedId, binding.resolvedId))).map(r => String(r.dataNeedId));
}
function bindingRecords(sessionId: string, manifest: V4Artifact, resources: ValidatedFullTextResource[], contract: V4Artifact): FullTextResourceRecordInput[] {
  const bindings = resources.map(resource => ({ resourceArtifactId: resource.artifact.id, resourceArtifactSha256: resource.artifact.sha256, dataNeedIds: matchedNeeds(resource, contract) })).filter(b => b.dataNeedIds.length);
  if (!bindings.length) return [];
  const requestId = `parent-primary-binding:${hash([sessionId, manifest.sha256, contract.sha256])}`;
  return [{ requestId, artifactId: `external:${hash(requestId)}`, record: { schemaVersion: PARENT_PRIMARY_REUSE_BINDING_SCHEMA, category: "supporting_document", accessLevel: "supporting_material",
    route: PARENT_PRIMARY_REUSE_ROUTE, policy: { ...PARENT_PRIMARY_REUSE_BINDING }, sessionId, manifestId: manifest.id, manifestSha256: manifest.sha256,
    contractArtifactId: contract.id, contractArtifactSha256: contract.sha256, bindings,
    notice: "Mechanical source identity binding to the current accepted Data Contract only. Required scientific checks, access, complete reading and usability remain separate." } }];
}
function validated(value: V4Session | readonly V4Artifact[]): ValidatedFullTextResource[] {
  const { artifacts, manifest, resources } = checkedBanks(value), adapters = artifacts.filter(a => rec(a.content.record).schemaVersion === PARENT_PRIMARY_REUSE_BINDING_SCHEMA);
  if (!manifest) { if (adapters.length) fail("orphan current Data binding."); return []; }
  if (adapters.length) {
    const contract = contractAt(artifacts), expected = bindingRecords(String(manifest.content.sessionId), manifest, resources, contract);
    if (!Array.isArray(value)) {
      const session = value as V4Session, accepted = session.stages.data_contract;
      if (accepted?.status !== "accepted" || !accepted.acceptedArtifactIds.includes(contract.id)) fail("current supply adapter has no accepted current Data Contract.");
    }
    if (adapters.length !== 1 || expected.length !== 1) fail("current Data binding inventory is incomplete or duplicated.");
    const adapter = artifactAt(artifacts, expected[0].artifactId, true);
    if (adapter.stageId !== PARENT_PRIMARY_REUSE_POLICY.supplyStageId || !isDeepStrictEqual(adapter.content.record, expected[0].record)) fail("current accepted contract or source binding changed.");
    for (const resource of resources) {
      const dataNeedIds = matchedNeeds(resource, contract);
      if (dataNeedIds.length) resource.currentDataSupplyBinding = { contractArtifactId: contract.id, contractArtifactSha256: contract.sha256, dataNeedIds };
    }
  }
  return resources;
}
function conflictsWithOriginal(artifact: V4Artifact, sourceId: string, resource: ValidatedFullTextResource): boolean {
  if (artifact.id === sourceId) return true;
  const record = rec(artifact.content.record);
  if (artifact.kind !== "external_evidence" || record.accessLevel !== "full_text"
    || !["engine_observed", "operator_supplied"].includes(String(artifact.content.admission))) return false;
  const expected = fullTextSourceIdentity(resource.record.provider, resource.record.resourceBinding.resolvedId);
  const binding = rec(record.resourceBinding), receipt = rec(record.receiptBinding);
  return [binding.resolvedId, receipt.resolvedId, record.sourceIdentity, record.sourceUrl].some(value => {
    try {
      if (record.provider !== undefined && record.provider !== resource.record.provider || typeof value !== "string") return false;
      return fullTextSourceIdentity(resource.record.provider, value).baseId.toLowerCase() === expected.baseId.toLowerCase();
    } catch { return false; }
  });
}
/** Fail-closed capability projection; uploads and partial banks grant no original reading. */
export function validatedParentPrimaryResources(artifacts: readonly V4Artifact[]): ValidatedFullTextResource[] {
  try { return validated(artifacts); } catch { return []; }
}
/** Load-time validation; pass the session to additionally reject a later fork transplant. */
export function validateParentPrimaryReuseStructure(value: V4Session | readonly V4Artifact[]): void { validated(value); }
/** Pure local one-time admission; runtime supplies only actual journal-owned, hash-verified blob bytes. */
export function buildParentPrimaryReuseArtifacts(session: V4Session, value: ParentPrimaryReuseInput, sources: readonly V4Session[], receipts: readonly ParentPrimaryReceipt[]): V4Artifact[] {
  const input = inputValue(value); validateForkedCheckpointSources(session, sources);
  const parent = sources[0], link = session.forkedFrom;
  if (!parent || !link || input.sourceSessionId !== link.sourceSessionId || input.sourceRevision !== link.sourceRevision || input.sourceSnapshotSha256 !== link.sourceSnapshotSha256)
    fail("input must bind the exact direct parent snapshot.");
  validateParentPrimaryReuseStructure(session);
  const existing = session.artifacts.find(a => a.id === identities(session.id, input).manifestId);
  if (existing) { if (!isDeepStrictEqual(existing.content.request, input)) fail("request identity already binds different content."); return []; }
  if (existingBanks(session.artifacts).length) fail("this child already has its one immutable parent resource admission.");
  if (session.revision !== input.expectedRevision || session.status !== "paused" || !session.forwardOperatorPaused || session.terminal || session.dataStageHold
    || session.totalRequests || session.attempts.length || session.activeAttemptId || session.activeCommandKey || session.pendingWorkspaceTool
    || session.commands.some(c => c.status === "running") || session.stageId !== link.startStageId
    || !(PARENT_PRIMARY_REUSE_POLICY.admissionStages as readonly string[]).includes(session.stageId)
    || !hasDataDerivationAssessmentPolicy(session) || !hasDataSupplyPolicy(session) || session.stageProtocolId !== "manual-research-v1" || !session.manualProvider)
    fail("admission requires an unused, native, paused Data child with no active work, hold or prepared request.");
  const claimIds = parentPrimaryReuseClaimIds(parent, input.sourceArtifactIds);
  if (receipts.length !== claimIds.length || new Set(receipts.map(r => r.claim.id)).size !== receipts.length || receipts.some(r => !claimIds.includes(r.claim.id)))
    fail("exact original recorded claim inventory is required.");
  const historical = validatedDataSupplyResources(parent.artifacts), groups: ClosureGroup[] = [];
  const historicalContract = contractAt(parent.artifacts), historicalState = parent.stages.data_contract;
  if (historicalState?.status !== "accepted" || !historicalState.acceptedArtifactIds.includes(historicalContract.id)) fail("the original Data Contract must retain its recorded accepted authority.");
  for (const sourceId of input.sourceArtifactIds) {
    const available = historical.filter(r => r.record.resourceBinding.sourceArtifactId === sourceId);
    if (available.length !== 1) fail("selected primary source lacks one valid original contract-bound direct supply descriptor.");
    const oldResource = available[0], oldBinding = oldResource.record.resourceBinding;
    if (session.artifacts.some(a => conflictsWithOriginal(a, sourceId, oldResource)))
      fail("selected original conflicts with an existing child source identity.");
    if (groups.some(g => g.rootArtifactId === oldBinding.rootArtifactId)) continue;
    const linked = validatedDirectDataSupplyRoot(parent.artifacts, oldBinding.rootArtifactId), contract = contractAt(parent.artifacts);
    const owners = sources.filter(s => s.attempts.some(a => a.id === linked.pending.attemptId));
    if (owners.length !== 1) fail("original completed acquisition attempt must have one exact frozen ancestor owner.");
    const originalAttempt = validateDirectDataSupplyAttempt(linked, owners[0].attempts), owner = owners[0];
    const attempt: ClosureGroup["attempt"] = { id: originalAttempt.id, stageId: originalAttempt.stageId, status: originalAttempt.status,
      inputFingerprint: originalAttempt.inputFingerprint, response: originalAttempt.response, responseSha256: originalAttempt.responseSha256,
      workspaceToolCompletion: structuredClone(originalAttempt.workspaceToolCompletion) };
    for (const id of [...linked.receiptArtifactIds, linked.pending.policyArtifactId]) if (!isDeepStrictEqual(artifactAt(owner.artifacts, id), artifactAt(parent.artifacts, id)))
      fail("original acquisition artifacts differ from the attempt's owning ancestor.");
    const oldGroup = historical.filter(r => r.libraryArtifact.id === oldResource.libraryArtifact.id);
    const ids = new Set([linked.root.id, linked.pending.policyArtifactId, contract.id, oldResource.libraryArtifact.id, ...linked.receiptArtifactIds,
      ...oldGroup.map(r => r.artifact.id), ...parent.artifacts.filter(a => a.kind === "source_seed").map(a => a.id),
      ...(contract.content.requirements as unknown[]).map(rec).flatMap(r => parent.artifacts.some(a => a.id === r.sourceIdentity) ? [String(r.sourceIdentity)] : [])]);
    const claimId = `tool:${sha(`${linked.pending.attemptId}\0${linked.pending.responseSha256}`)}`, receipt = receipts.find(r => r.claim.id === claimId)!;
    groups.push({ artifacts: parent.artifacts.filter(a => ids.has(a.id)), rootArtifactId: linked.root.id, libraryArtifactId: oldResource.libraryArtifact.id,
      attempt, attemptSource: sourceBinding(owner), ...receipt });
  }
  const closure: Closure = { schemaVersion: "v4-parent-primary-original-closure-v1", groups };
  const additions = records(session.id, session.stageId, fingerprintForSession(session), input, JSON.stringify(closure));
  if (additions.some(a => session.artifacts.some(prior => prior.id === a.id))) fail("generated parent resource identity already exists.");
  if (session.artifacts.filter(a => a.kind === "external_evidence").length + additions.filter(a => a.kind === "external_evidence").length > MANUAL_RESEARCH_EVIDENCE_COUNT)
    fail("complete resource inventory exceeds the original evidence allowance.");
  validateParentPrimaryReuseStructure({ ...session, artifacts: [...session.artifacts, ...additions] });
  return structuredClone(additions);
}
/** Current-contract adapter only; descriptor identities, pause, attempts and budgets are never mutated. */
export function createParentPrimaryBindingRecords(session: V4Session): FullTextResourceRecordInput[] {
  if (!dataSupplyPolicyForAttempt(session) || session.stageId !== PARENT_PRIMARY_REUSE_POLICY.supplyStageId || session.activeAttemptId || session.activeCommandKey || session.pendingWorkspaceTool || session.terminal) return [];
  validateParentPrimaryReuseStructure(session);
  const { manifest, resources } = checkedBanks(session); if (!manifest) return [];
  const contract = contractAt(session.artifacts), accepted = session.stages.data_contract;
  if (accepted?.status !== "accepted" || !accepted.acceptedArtifactIds.includes(contract.id)) fail("current Data Contract has not been accepted.");
  return bindingRecords(session.id, manifest, resources, contract);
}
