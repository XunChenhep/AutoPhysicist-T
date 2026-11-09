import { isDeepStrictEqual } from "node:util";
import { acquisitionHash } from "./acquisitionHttp.js";
import { dataSupplyPolicyForAttempt, hasDataSupplyPolicy } from "./dataSupplyPolicy.js";
import { contributionAllowsDoi, isContributionEvidencePolicyRecord } from "./contributionEvidencePolicy.js";
import { fullTextQueries, isWorkspaceFullTextPolicyRecord, validateWorkspaceToolReceipts, workspaceToolReceiptBinding } from "./workspaceToolRequests.js";
import { fullTextSourceIdentity, matchesFullTextIdentity } from "./fullTextSourceIdentity.js";
import { validateStoredLiveFullTextResult, type LiveFullTextResult } from "./liveFullText.js";
import type { FullTextResourceRecord, FullTextResourceRecords, ValidatedFullTextResource } from "./fullTextResources.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4Session } from "./types.js";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { MAX_FORK_ANCESTORS } from "./forkedCheckpoint.js";

export const DATA_SUPPLY_ROUTE = "data_supply_available_not_read";
const RESOURCE = "v4-full-text-resource-v1", INDEX = "v4-full-text-resource-index-v1";
const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => acquisitionHash(canonical(value));
function fail(): never { throw new Error("Data supply requires exact immutable completed retrieval, policy, source and accepted contract bindings."); }
function artifactAt(artifacts: readonly V4Artifact[], id: unknown, engine = false): V4Artifact {
  const matches = artifacts.filter(item => item.id === id), item = matches[0];
  if (matches.length !== 1 || !sha(item.sha256) || hash(item.content) !== item.sha256) fail();
  if (engine && (item.kind !== "external_evidence" || item.author !== "local_mechanical"
    || item.content.schemaVersion !== "v4-external-evidence-v1" || item.content.admission !== "engine_observed"
    || !sha(item.content.sourceInputFingerprint))) fail();
  return item;
}
function dataContract(artifacts: readonly V4Artifact[], id: unknown): V4Artifact {
  const item = artifactAt(artifacts, id);
  if (item.id !== "data_contract:data_contract" || item.kind !== "data_contract" || item.stageId !== "data_contract"
    || !["externally_supplied", "simulated_api"].includes(item.author) || !Array.isArray(item.content.requirements)) fail();
  return item;
}
function matchedNeeds(contract: V4Artifact, source: V4Artifact, artifacts: readonly V4Artifact[]): string[] {
  const record = rec(source.content.record), binding = rec(record.receiptBinding);
  const matches = (contract.content.requirements as unknown[]).map(rec).filter(requirement => {
    if (requirement.requiredAccess !== "full_text" || typeof requirement.dataNeedId !== "string" || !requirement.dataNeedId) return false;
    if ([source.id, record.rawSha256].includes(requirement.sourceIdentity)) return true;
    const reference = artifacts.find(item => item.id === requirement.sourceIdentity);
    const identities = [requirement.sourceIdentity, ...(reference ? [rec(artifactAt(artifacts, reference.id).content.record).sourceIdentity,
      rec(reference.content.record).sourceUrl] : [])];
    return identities.some(identity => {
      try { return matchesFullTextIdentity(identity, record.provider as "arxiv" | "inspire", String(binding.requestedId), String(binding.resolvedId)); }
      catch { return false; }
    });
  }).map(item => item.dataNeedId as string);
  if (new Set(matches).size !== matches.length) fail();
  return matches;
}

/** The direct admission path already retained the complete raw outcome and individually admitted originals.
 * Verify that whole chain again; descriptors never confer authority on an uploaded lookalike. */
function directRoot(artifacts: readonly V4Artifact[], rootId: unknown) {
  const root = artifactAt(artifacts, rootId, true), record = rec(root.content.record), tool = rec(record.workspaceToolBinding);
  if (!["novelty_context_check", "data_auto_acquisition"].includes(root.stageId) || record.schemaVersion !== "v4-workspace-tool-receipt-v1"
    || tool.outcome !== "completed" || tool.stageId !== root.stageId || typeof tool.attemptId !== "string" || !tool.attemptId
    || !sha(tool.responseSha256) || !sha(tool.inputFingerprint) || !sha(tool.policySha256)
    || record.rejectedRetrievalResult !== undefined || record.unadmittedRetrieval !== undefined || record.error !== undefined) fail();
  const policy = artifactAt(artifacts, tool.policyArtifactId, true);
  if (policy.sha256 !== tool.policySha256 || policy.stageId !== root.stageId
    || !(root.stageId === "data_auto_acquisition" ? isWorkspaceFullTextPolicyRecord(policy.content.record) : isContributionEvidencePolicyRecord(policy.content.record))) fail();
  validateStoredLiveFullTextResult(record.retrievalResult);
  const result = record.retrievalResult as LiveFullTextResult;
  const queries = fullTextQueries(result.receipt.queries, contributionAllowsDoi(policy.content.record));
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: root.stageId, tool: "arxiv_full_text",
    attemptId: tool.attemptId, responseSha256: tool.responseSha256, inputFingerprint: tool.inputFingerprint,
    policyArtifactId: policy.id, policySha256: policy.sha256, queries };
  const receiptArtifacts = artifacts.filter(item => isDeepStrictEqual(rec(item.content.record).workspaceToolBinding, workspaceToolReceiptBinding(pending, "completed")));
  receiptArtifacts.forEach(item => artifactAt(artifacts, item.id, true));
  const receiptArtifactIds = receiptArtifacts.map(item => item.id);
  validateWorkspaceToolReceipts(pending, "completed", artifacts, receiptArtifactIds);
  const seeds = artifacts.filter(item => item.kind === "source_seed");
  if (seeds.length !== 1 || artifactAt(artifacts, seeds[0].id).content.sourceScopeSha256 !== result.receipt.sourceScopeSha256) fail();
  const sources = result.evidenceRecords.map(source => {
    const matches = receiptArtifacts.filter(item => { const copy = structuredClone(rec(item.content.record)); delete copy.workspaceToolBinding; return isDeepStrictEqual(copy, source); });
    if (matches.length !== 1) fail();
    return matches[0];
  });
  return { root, result, pending, receiptArtifactIds, sources };
}
/** Complete direct acquisition validation for trusted parent-resource admission. */
export const validatedDirectDataSupplyRoot = directRoot;
export type DirectDataSupplyAttempt = Pick<V4Session["attempts"][number], "id" | "stageId" | "status" | "inputFingerprint" | "responseSha256" | "workspaceToolCompletion">;
export function validateDirectDataSupplyAttempt<T extends DirectDataSupplyAttempt>(linked: ReturnType<typeof directRoot>, attempts: readonly T[]): T {
  const matches = attempts.filter(item => item.id === linked.pending.attemptId), attempt = matches[0], completion = attempt?.workspaceToolCompletion;
  if (matches.length !== 1 || attempt.status !== "tool_requested" || attempt.stageId !== linked.pending.stageId
    || attempt.inputFingerprint !== linked.pending.inputFingerprint || attempt.responseSha256 !== linked.pending.responseSha256
    || completion?.outcome !== "completed" || !isDeepStrictEqual(completion.receiptArtifactIds, linked.receiptArtifactIds)
    || completion.payloadSha256 !== hash({ attemptId: attempt.id, responseSha256: attempt.responseSha256, receiptArtifactIds: linked.receiptArtifactIds, outcome: "completed" })) fail();
  return attempt;
}
function identity(sessionId: string, contract: V4Artifact, root: V4Artifact, position?: number) {
  const key = hash([sessionId, contract.sha256, root.id, root.sha256]);
  const requestId = position === undefined ? `data-supply-index:${key}` : `data-supply-resource:${key}:${position}`;
  return { requestId, artifactId: `external:${hash(requestId)}` };
}
/** An official fork intentionally does not copy attempts. Its exact immutable prefix inventory,
 * together with the unchanged completed root, is the distinct historical provenance authority. */
function inheritedRoot(artifacts: readonly V4Artifact[], sessionId: string, linked: ReturnType<typeof directRoot>, sessionLineage?: unknown, expectedOriginSha256?: unknown) {
  let origin = artifactAt(artifacts, "forked-checkpoint:origin"), owner: string | undefined;
  const seen = new Set<string>();
  const stages: readonly string[] = WORKFLOW_DEFINITION.navigatorStages.map(item => item.id);
  const checkOrigin = (item: V4Artifact) => {
    const lineage = rec(item.content), checkpoint = stages.indexOf(String(lineage.checkpointStageId));
    if (item.id !== "forked-checkpoint:origin" || item.kind !== "forked_checkpoint_record" || item.author !== "local_mechanical"
      || !sha(item.sha256) || hash(lineage) !== item.sha256 || lineage.schemaVersion !== "v4-forked-checkpoint-v1"
      || !sha(lineage.sourceSnapshotSha256) || !sha(lineage.requestIdSha256) || typeof lineage.sourceSessionId !== "string" || !lineage.sourceSessionId
      || !Number.isSafeInteger(lineage.sourceRevision) || Number(lineage.sourceRevision) < 0 || lineage.budgetReset !== true
      || checkpoint < 0 || stages.indexOf(String(lineage.startStageId)) <= checkpoint || item.stageId !== lineage.startStageId
      || !Array.isArray(lineage.inheritedArtifacts) || !lineage.inheritedArtifacts.length) fail();
    const inherited = lineage.inheritedArtifacts.map(rec);
    if (new Set(inherited.map(row => row.id)).size !== inherited.length) fail();
    for (const row of inherited) {
      const artifact = artifactAt(artifacts, row.id), stage = stages.indexOf(artifact.stageId);
      if (artifact.sha256 !== row.sha256 || stage < 0 || stage > checkpoint || artifact.kind === "forked_checkpoint_record") fail();
    }
    return lineage;
  };
  for (let depth = 0; expectedOriginSha256 !== undefined && origin.sha256 !== expectedOriginSha256; depth++) {
    const lineage = checkOrigin(origin), nested = rec(lineage.sourceOrigin);
    if (depth >= MAX_FORK_ANCESTORS || seen.has(String(lineage.sourceSessionId))
      || nested.id !== "forked-checkpoint:origin" || nested.kind !== "forked_checkpoint_record" || nested.author !== "local_mechanical"
      || !sha(nested.sha256) || hash(nested.content) !== nested.sha256 || !Array.isArray(lineage.inheritedArtifacts)
      || !Array.isArray(rec(nested.content).inheritedArtifacts)) fail();
    const inherited = lineage.inheritedArtifacts.map(rec);
    if ((rec(nested.content).inheritedArtifacts as unknown[]).map(rec).some(item => !inherited.some(parent => parent.id === item.id && parent.sha256 === item.sha256))) fail();
    seen.add(String(lineage.sourceSessionId)); owner = String(lineage.sourceSessionId);
    origin = nested as unknown as V4Artifact;
  }
  if (owner !== undefined && owner !== sessionId) fail();
  const lineage = checkOrigin(origin);
  if (lineage.sourceSessionId === sessionId || seen.has(String(lineage.sourceSessionId))
    || sessionLineage !== undefined && !isDeepStrictEqual(lineage, sessionLineage)) fail();
  const inherited = (lineage.inheritedArtifacts as unknown[]).map(rec);
  const required = [...linked.receiptArtifactIds, linked.pending.policyArtifactId, ...artifacts.filter(item => item.kind === "source_seed").map(item => item.id)];
  if (required.some(id => !inherited.some(item => item.id === id && item.sha256 === artifactAt(artifacts, id).sha256))) fail();
  return { originArtifactId: origin.id, originArtifactSha256: origin.sha256, sourceSessionId: lineage.sourceSessionId,
    sourceRevision: lineage.sourceRevision, sourceSnapshotSha256: lineage.sourceSnapshotSha256 };
}
function recordsFor(artifacts: readonly V4Artifact[], sessionId: string, policy: unknown, contract: V4Artifact, linked: ReturnType<typeof directRoot>, inheritedFrom?: ReturnType<typeof inheritedRoot>): FullTextResourceRecords | null {
  if (!sessionId || !hasDataSupplyPolicy({ dataSupplyPolicy: policy })) fail();
  const selected = linked.sources.map(source => ({ source, dataNeedIds: matchedNeeds(contract, source, artifacts) })).filter(item => item.dataNeedIds.length);
  if (!selected.length) return null;
  const indexIdentity = identity(sessionId, contract, linked.root);
  const common = { route: DATA_SUPPLY_ROUTE, dataSupplyPolicy: structuredClone(policy), sessionId,
    ...(inheritedFrom ? { inheritedFrom: structuredClone(inheritedFrom) } : {}),
    rootArtifactId: linked.root.id, rootArtifactSha256: linked.root.sha256,
    contractArtifactId: contract.id, contractArtifactSha256: contract.sha256,
    resultSha256: acquisitionHash(JSON.stringify(linked.result)), resultBytes: Buffer.byteLength(JSON.stringify(linked.result)),
    sourceScopeSha256: linked.result.receipt.sourceScopeSha256, receiptArtifactIds: linked.receiptArtifactIds };
  const resources = selected.map(({ source, dataNeedIds }, position) => {
    const original = rec(source.content.record), sourceBinding = rec(original.receiptBinding);
    const sourceIdentity = fullTextSourceIdentity(original.provider as "arxiv" | "inspire", String(sourceBinding.requestedId));
    const record: FullTextResourceRecord = { schemaVersion: RESOURCE, category: "literature_document", accessLevel: "full_text", readingStatus: "available_not_read",
      sourceIdentity: sourceIdentity.baseId, sourceUrl: String(original.sourceUrl), title: String(original.title), observedAt: String(original.observedAt),
      provider: original.provider as "arxiv" | "inspire", representation: original.representation as "tex" | "pdf",
      textSha256: String(original.textSha256), textBytes: Number(original.textBytes),
      acquisition: original.acquisition as FullTextResourceRecord["acquisition"], liveRetrievalByApplication: original.liveRetrievalByApplication === true,
      ...(original.cacheProvenance ? { cacheProvenance: structuredClone(original.cacheProvenance) as FullTextResourceRecord["cacheProvenance"] } : {}),
      resourceBinding: { ...structuredClone(common), indexArtifactId: indexIdentity.artifactId, libraryPosition: position,
        sourceArtifactId: source.id, sourceArtifactSha256: source.sha256, queryId: String(sourceBinding.queryId),
        requestedId: String(sourceBinding.requestedId), resolvedId: String(sourceBinding.resolvedId), dataNeedIds },
      limitations: [...original.limitations as string[],
        "This complete descriptor proves acquired supply only. Reading this descriptor does not claim to read the original paper; its reading status is available_not_read.",
        "Data Intake requires complete original primary files and an exact separately recorded reading note. Original raw bytes, source files and retrieval receipts remain immutable; no historical reading or usability is inferred."] };
    return { ...identity(sessionId, contract, linked.root, position), record };
  });
  return { index: { ...indexIdentity, record: { schemaVersion: INDEX, category: "supporting_document", accessLevel: "supporting_material",
    title: "Data supply inventory bound to complete unchanged originals", readingStatus: "available_not_read", libraryBinding: common,
    resources: resources.map(resource => ({ artifactId: resource.artifactId, recordSha256: hash(resource.record),
      sourceArtifactId: rec(resource.record.resourceBinding).sourceArtifactId, sourceArtifactSha256: rec(resource.record.resourceBinding).sourceArtifactSha256 })),
    notice: "Original full-text projections and raw response bytes remain in the exact linked immutable records. This inventory neither summarizes nor scientifically reads them." } }, resources };
}
/** Reconstruct unchanged historical descriptors inside an already authenticated parent closure.
 * This does not itself authenticate the parent or confer admission authority. */
export const directDataSupplyResourceRecords = recordsFor;

/** Policy-bound idle creation only; never touches old artifacts, attempts, quotas or retrieval state. */
export function createDataSupplyResourceRecords(session: V4Session): FullTextResourceRecords[] {
  const policy = dataSupplyPolicyForAttempt(session);
  if (!policy || session.stageId !== "data_auto_acquisition" || session.activeAttemptId || session.pendingWorkspaceTool || session.activeCommandKey || session.terminal) return [];
  const contract = dataContract(session.artifacts, "data_contract:data_contract"), accepted = session.stages.data_contract;
  if (accepted?.status !== "accepted" || !accepted.acceptedArtifactIds.includes(contract.id)) fail();
  const groups: FullTextResourceRecords[] = [];
  for (const root of session.artifacts.filter(item => {
    const record = rec(item.content.record);
    return item.kind === "external_evidence" && item.author === "local_mechanical" && item.content.admission === "engine_observed"
      && ["novelty_context_check", "data_auto_acquisition"].includes(item.stageId) && record.schemaVersion === "v4-workspace-tool-receipt-v1"
      && String(rec(rec(record.retrievalResult).receipt).schemaVersion).startsWith("v4-live-full-text-receipt-")
      && rec(record.workspaceToolBinding).outcome === "completed";
  })) {
    const linked = directRoot(session.artifacts, root.id), attempts = session.attempts.filter(item => item.id === linked.pending.attemptId), attempt = attempts[0];
    const completion = attempt?.workspaceToolCompletion;
    let inheritedFrom: ReturnType<typeof inheritedRoot> | undefined;
    if (!attempts.length && session.forkedFrom) inheritedFrom = inheritedRoot(session.artifacts, session.id, linked, session.forkedFrom);
    else if (attempts.length !== 1 || attempt.status !== "tool_requested" || attempt.stageId !== linked.pending.stageId
      || attempt.inputFingerprint !== linked.pending.inputFingerprint || attempt.responseSha256 !== linked.pending.responseSha256
      || completion?.outcome !== "completed" || !isDeepStrictEqual(completion.receiptArtifactIds, linked.receiptArtifactIds)
      || completion.payloadSha256 !== hash({ attemptId: attempt.id, responseSha256: attempt.responseSha256, receiptArtifactIds: linked.receiptArtifactIds, outcome: "completed" })) fail();
    const records = recordsFor(session.artifacts, session.id, policy, contract, linked, inheritedFrom);
    if (records) groups.push(records);
  }
  return groups;
}

/** A complete exact descriptor group, its immutable direct originals and the original completed receipt are all mandatory. */
export function validatedDataSupplyResources(artifacts: readonly V4Artifact[]): ValidatedFullTextResource[] {
  const result: ValidatedFullTextResource[] = [];
  for (const candidate of artifacts.filter(item => rec(item.content.record).schemaVersion === INDEX && rec(rec(item.content.record).libraryBinding).route === DATA_SUPPLY_ROUTE)) {
    try {
      const library = artifactAt(artifacts, candidate.id, true), binding = rec(rec(library.content.record).libraryBinding);
      if (library.stageId !== "data_auto_acquisition") fail();
      const linked = directRoot(artifacts, binding.rootArtifactId), contract = dataContract(artifacts, binding.contractArtifactId);
      const sessionId = String(binding.sessionId ?? "");
      const inheritedFrom = binding.inheritedFrom === undefined ? undefined : inheritedRoot(artifacts, sessionId, linked, undefined, rec(binding.inheritedFrom).originArtifactSha256);
      if (!isDeepStrictEqual(binding.inheritedFrom, inheritedFrom)) fail();
      const expected = recordsFor(artifacts, sessionId, binding.dataSupplyPolicy, contract, linked, inheritedFrom);
      if (!expected || expected.index.artifactId !== library.id || !isDeepStrictEqual(expected.index.record, library.content.record)) fail();
      const candidates = artifacts.filter(item => rec(item.content.record).schemaVersion === RESOURCE && rec(rec(item.content.record).resourceBinding).indexArtifactId === library.id);
      if (candidates.length !== expected.resources.length) fail();
      const batch = expected.resources.map(item => {
        const artifact = artifactAt(artifacts, item.artifactId, true), record = item.record as FullTextResourceRecord;
        if (artifact.stageId !== "data_auto_acquisition" || !isDeepStrictEqual(artifact.content.record, record)) fail();
        const source = artifactAt(artifacts, record.resourceBinding.sourceArtifactId, true), projectionText = String(rec(source.content.record).text);
        // validateStoredLiveFullTextResult already checks the exact complete projection, raw originals and primary-file inventory.
        const projection = JSON.parse(projectionText);
        return { artifact, record: structuredClone(record), libraryArtifact: library, projectionText, files: structuredClone(projection.files) };
      });
      result.push(...batch);
    } catch { /* Any broken or partial binding supplies no reading capability. */ }
  }
  return result;
}
