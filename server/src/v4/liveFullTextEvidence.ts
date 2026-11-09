import { isDeepStrictEqual } from "node:util";
import { acquisitionHash } from "./acquisitionHttp.js";
import { matchesFullTextIdentity } from "./fullTextSourceIdentity.js";
import { researchRecord as rec } from "./scientificScope.js";
import { fullTextQueries, validateWorkspaceToolReceipts, isWorkspaceFullTextPolicyRecord, WORKSPACE_TOOL_OUTCOMES } from "./workspaceToolRequests.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4WorkspaceToolOutcome } from "./types.js";
import { contributionAllowsDoi, isContributionEvidencePolicyRecord, FULL_TEXT_ACQUISITION_STAGES } from "./contributionEvidencePolicy.js";

// Match the controller's scientific-artifact hash domain, not execution receipt canonicalization.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const hash = (value: unknown) => acquisitionHash(canonical(value));
const isSha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

/** Additional identity equivalence only for complete, actually read engine-admitted
 * full text. It neither changes the frozen contract nor promotes ordinary uploads/search
 * metadata. False leaves the caller's existing literal identity rules unchanged. */
export function matchesVerifiedFullTextSourceIdentity(identity: unknown, artifact: V4Artifact | undefined,
  context: { artifacts: readonly V4Artifact[]; readArtifactIds: readonly string[] }): boolean {
  try {
    if (typeof identity !== "string" || !artifact || artifact.kind !== "external_evidence" || !FULL_TEXT_ACQUISITION_STAGES.includes(artifact.stageId)
      || artifact.author !== "local_mechanical" || artifact.content.admission !== "engine_observed") return false;
    const actual = context.artifacts.filter(item => item.id === artifact.id);
    if (actual.length !== 1 || !isDeepStrictEqual(actual[0], artifact)) return false;
    const record = rec(artifact.content.record), binding = rec(record.workspaceToolBinding);
    if (record.schemaVersion !== "v4-program-evidence-record-v1" || record.category !== "literature_document"
      || !["arxiv", "inspire"].includes(String(record.provider)) || record.accessLevel !== "full_text" || binding.stageId !== artifact.stageId
      || !WORKSPACE_TOOL_OUTCOMES.includes(binding.outcome as V4WorkspaceToolOutcome)
      || ![binding.responseSha256, binding.inputFingerprint, binding.policySha256].every(isSha)
      || typeof binding.attemptId !== "string" || !binding.attemptId || typeof binding.policyArtifactId !== "string" || !binding.policyArtifactId) return false;
    const matching = context.artifacts.filter(item => isDeepStrictEqual(rec(item.content.record).workspaceToolBinding, binding));
    if (matching.some(item => !context.readArtifactIds.includes(item.id) || hash(item.content) !== item.sha256)) return false;
    const roots = matching.filter(item => rec(item.content.record).schemaVersion === "v4-workspace-tool-receipt-v1");
    if (roots.length !== 1) return false;
    const policy = context.artifacts.filter(item => item.id === binding.policyArtifactId);
    if (policy.length !== 1 || policy[0].kind !== "external_evidence" || policy[0].author !== "local_mechanical"
      || policy[0].content.admission !== "engine_observed" || policy[0].sha256 !== binding.policySha256 || hash(policy[0].content) !== policy[0].sha256
      || !(artifact.stageId === "data_auto_acquisition" ? isWorkspaceFullTextPolicyRecord(policy[0].content.record)
        : isContributionEvidencePolicyRecord(policy[0].content.record))) return false;
    const result = rec(rec(roots[0].content.record).retrievalResult), receipt = rec(result.receipt);
    const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId: artifact.stageId, tool: "arxiv_full_text",
      attemptId: binding.attemptId, inputFingerprint: binding.inputFingerprint as string, responseSha256: binding.responseSha256 as string,
      policyArtifactId: binding.policyArtifactId, policySha256: binding.policySha256 as string, queries: fullTextQueries(receipt.queries, contributionAllowsDoi(policy[0].content.record)) };
    // This verifies original HTTP bytes (historical on a cache hit), version resolution,
    // current-task cache provenance/zero-HTTP accounting, all primary files, projection,
    // source scope and the root-to-separate-record inventory. The read-ID requirement above
    // deliberately remains unchanged: reusing original bytes never imports an old reading.
    validateWorkspaceToolReceipts(pending, binding.outcome as V4WorkspaceToolOutcome, context.artifacts, matching.map(item => item.id));
    return matchesFullTextIdentity(identity, record.provider as "arxiv" | "inspire",
      String(rec(record.receiptBinding).requestedId), String(rec(record.receiptBinding).resolvedId));
  } catch { return false; }
}
