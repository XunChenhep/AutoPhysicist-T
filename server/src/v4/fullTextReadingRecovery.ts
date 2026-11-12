import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { V4Artifact, V4ProviderRequest } from "./types.js";
import { V4ResultValidationError } from "./contract.js";
import { contributionFullTextRecoveryEnabled } from "./fullTextReading.js";
import { matchesVerifiedFullTextSourceIdentity } from "./liveFullTextEvidence.js";
import { scientificReferences } from "./researchContext.js";

const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

/** Request-only non-reading view after a recorded, explicit provider length rejection.
 * No artifact is changed, no failed send becomes reading, and no scientific input
 * referenced by the current complete authority closure can be omitted. */
export function rejectedDirectFullTextView(request: V4ProviderRequest, selected: readonly V4Artifact[]) {
  if (!contributionFullTextRecoveryEnabled(request) || request.contextRecoveryLimit?.stageId !== request.stageId) return null;
  const documents = selected.filter(artifact => {
    const record = rec(artifact.content.record), binding = rec(record.workspaceToolBinding);
    return artifact.stageId === request.stageId && record.schemaVersion === "v4-program-evidence-record-v1"
      && record.category === "literature_document" && record.accessLevel === "full_text" && binding.outcome === "completed";
  });
  if (!documents.length) return null;
  const omitted = new Map<string, V4Artifact>(), reads = selected.map(artifact => artifact.id);
  const availableNotRead = documents.map(artifact => {
    const record = rec(artifact.content.record), sourceIdentity = String(record.sourceIdentity);
    if (!matchesVerifiedFullTextSourceIdentity(sourceIdentity, artifact, { artifacts: request.artifacts, readArtifactIds: reads }))
      throw new V4ResultValidationError(["Rejected full-text recovery requires exact intact completed source receipts and all original document bytes."]);
    const group = selected.filter(item => isDeepStrictEqual(rec(item.content.record).workspaceToolBinding, record.workspaceToolBinding));
    const root = group.find(item => rec(item.content.record).schemaVersion === "v4-workspace-tool-receipt-v1")!;
    group.forEach(item => omitted.set(item.id, item));
    // The verified projection is complete; only its identity/size, never scientific prose, enters this view.
    const projection = JSON.parse(String(record.text)) as { files: Array<{ fileName: string; text: string }> };
    return { sourceArtifactId: artifact.id, sourceArtifactSha256: artifact.sha256, sourceIdentity,
      sourceUrl: record.sourceUrl, title: record.title, provider: record.provider, readingStatus: "available_not_read",
      textSha256: record.textSha256, textBytes: record.textBytes, receiptOutcome: "completed",
      rootArtifactId: root.id, rootArtifactSha256: root.sha256,
      files: projection.files.map(file => ({ fileName: file.fileName, sha256: sha(file.text), bytes: Buffer.byteLength(file.text), utf16Length: file.text.length })) };
  });
  for (const artifact of selected.filter(item => !omitted.has(item.id))) scientificReferences(artifact.content, id => {
    if (omitted.has(id)) throw new V4ResultValidationError([`Complete scientific authority ${artifact.id} requires original full-text artifact ${id}; capacity recovery cannot replace a cited input with an unread identity.`]);
  });
  return { availableNotRead, omittedRawArtifacts: [...omitted.values()].map(artifact => ({ id: artifact.id, sha256: artifact.sha256,
    readingStatus: "available_not_read", originalBytes: Buffer.byteLength(JSON.stringify(artifact.content)) })),
  omittedArtifactIds: [...omitted.keys()] };
}
