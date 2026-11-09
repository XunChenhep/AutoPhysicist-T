import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { V4Attempt, V4ProviderRequest, V4Session } from "./types.js";
import type { StageContinuationSource } from "./stageContinuityTypes.js";
import { effectiveManualProvider, fingerprintForSession } from "./contract.js";
import { hasStageContinuityPolicy } from "./stageContinuityPolicy.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256 } from "./sameStageCorrection.js";
import { validatedFullTextResources } from "./fullTextResources.js";
import { materializeFullTextReading } from "./fullTextReading.js";
import { materializeContextReading } from "./contextEvidenceReading.js";
import { parseWorkspaceToolRequest, validateWorkspaceToolReceipts } from "./workspaceToolRequests.js";
import { protocolAdoptionCorrectionSourceMatches } from "./protocolAdoptionCorrection.js";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const rec = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}` : JSON.stringify(value) ?? "null";
const complete = (attempt: V4Attempt) => !!attempt.response?.trim() && attempt.responseSha256 === sha(attempt.response)
  && !!attempt.preparedInput && attempt.preparedInput.promptSha256 === sha(attempt.preparedInput.prompt)
  && attempt.preparedInput.inputBytes === Buffer.byteLength(attempt.preparedInput.prompt);

/** No API-supplied capacity claim is trusted. Reconstruct the exact immutable
 * pre-source artifact prefix and allow only its completed material additions. */
export function stageContinuationSource(session: V4Session, attempt: V4Attempt): StageContinuationSource | undefined {
  if (!hasStageContinuityPolicy(session) || !["artifact_access", "scientific_repair"].includes(attempt.kind)
    || session.contextRecoveryLimit?.stageId === attempt.stageId || attempt.inputFingerprint !== fingerprintForSession(session)) return undefined;
  const position = session.attempts.findIndex(row => row.id === attempt.id);
  const previous = (position < 0 ? session.attempts : session.attempts.slice(0, position)).filter(row => row.stageId === attempt.stageId);
  const source = previous.at(-1), provider = effectiveManualProvider(session);
  if (!source || !provider || source.modelId !== attempt.modelId || source.modelId !== provider.modelId
    || !isDeepStrictEqual(source.subject, attempt.subject)) return undefined;
  if (attempt.kind === "scientific_repair" ? source.status !== "rejected" || !session.repairIssues.length
    : !["tool_requested", "reading_recorded"].includes(source.status)) return undefined;
  if (!complete(source) || source.preparedInput!.contextTokens !== provider.contextTokens
    || source.preparedInput!.maxOutputTokens !== provider.maxOutputTokens || source.preparedInput!.safetyTokens !== provider.safetyTokens) return undefined;
  // These are the only lawful append boundaries. Verify the exact prefix once
  // instead of repeatedly serializing every possible preceding artifact list.
  const receiptPositions = source.workspaceToolCompletion?.receiptArtifactIds.map(id => session.artifacts.findIndex(a => a.id === id));
  const prefix = attempt.kind === "scientific_repair" ? session.artifacts.length
    : source.status === "reading_recorded" ? session.artifacts.length - 1
      : receiptPositions?.length ? Math.min(...receiptPositions) : -1;
  if (prefix < 1) return undefined;
  try {
    if (fingerprintForSession({ ...session, artifacts: session.artifacts.slice(0, prefix) }) !== source.inputFingerprint
      && !(attempt.kind === "scientific_repair" && protocolAdoptionCorrectionSourceMatches(session, attempt, source))) return undefined;
  }
  catch { return undefined; }
  if (session.artifacts.some(artifact => artifact.sha256 !== sha(canonical(artifact.content)))) return undefined;
  const added = session.artifacts.slice(prefix);
  const originalRequest = { ...session, sessionId: session.id, attemptId: source.id, stageId: source.stageId, kind: source.kind,
    modelId: source.modelId, inputFingerprint: source.inputFingerprint, subject: source.subject, artifacts: session.artifacts.slice(0, prefix),
    preparedInput: source.preparedInput, manualProvider: provider, requiredArtifactKinds: [], repairIssues: [], signal: new AbortController().signal } as V4ProviderRequest;
  if (attempt.kind === "scientific_repair" && added.length) return undefined;
  if (attempt.kind === "artifact_access") {
    if (!added.length) return undefined;
    if (source.status === "tool_requested") {
      const completion = source.workspaceToolCompletion;
      if (!completion || !["completed", "failed"].includes(completion.outcome) || !completion.receiptArtifactIds.length
        || !completion.receiptArtifactIds.every(id => added.some(a => a.id === id))
        || completion.payloadSha256 !== sha(canonical({ attemptId: source.id, responseSha256: source.responseSha256,
          receiptArtifactIds: completion.receiptArtifactIds, outcome: completion.outcome }))) return undefined;
      try {
        const pending = parseWorkspaceToolRequest(source.response!, originalRequest);
        if (!pending) return undefined;
        validateWorkspaceToolReceipts(pending, completion.outcome, session.artifacts, completion.receiptArtifactIds);
      } catch { return undefined; }
      const additionalResources = added.filter(a => !completion.receiptArtifactIds.includes(a.id));
      const resources = additionalResources.length ? validatedFullTextResources(session.artifacts) : [];
      if (additionalResources.some(a => !resources.some(resource =>
        (resource.artifact.id === a.id || resource.record.resourceBinding.indexArtifactId === a.id)
        && completion.receiptArtifactIds.includes(resource.record.resourceBinding.rootArtifactId)))) return undefined;
      if (added.some(a => a.kind !== "external_evidence" || a.author !== "local_mechanical" || a.content.admission !== "engine_observed")) return undefined;
    } else {
      if (added.length !== 1 || added[0].author !== "externally_supplied" || rec(added[0].content.readingBinding).attemptId !== source.id
        || rec(added[0].content.readingBinding).promptSha256 !== source.preparedInput!.promptSha256
        || rec(added[0].content.readingBinding).inputFingerprint !== source.inputFingerprint) return undefined;
      try {
        const contextReading = materializeContextReading(source.response!, originalRequest);
        const reading = contextReading ?? materializeFullTextReading(source.response!, originalRequest);
        if (!reading || reading.id !== added[0].id || added[0].stageId !== source.stageId
          || added[0].kind !== (contextReading ? "context_evidence_reading_note" : "full_text_reading_note")
          || !isDeepStrictEqual(reading.content, added[0].content)) return undefined;
      } catch { return undefined; }
    }
  }
  const baseline = previous.filter(row => ["tool_requested", "reading_recorded", "rejected"].includes(row.status)
    && row.modelId === attempt.modelId && isDeepStrictEqual(row.subject, attempt.subject) && (row === source || complete(row)))
    .reduce((best, row) => row.preparedInput!.inputBytes > best.preparedInput!.inputBytes ? row : best, source);
  return { sourceAttemptId: source.id, sourcePromptSha256: source.preparedInput!.promptSha256, sourceInputBytes: source.preparedInput!.inputBytes,
    sourceResponseSha256: source.responseSha256!, sourceInputFingerprint: source.inputFingerprint,
    baselineAttemptId: baseline.id, baselineInputBytes: baseline.preparedInput!.inputBytes, baselinePromptSha256: baseline.preparedInput!.promptSha256,
    stageId: attempt.stageId, inputFingerprint: attempt.inputFingerprint, modelId: attempt.modelId, kind: attempt.kind as StageContinuationSource["kind"],
    authoritySha256: correctionAuthoritiesSha256(session.artifacts), providerSha256: correctionProviderSha256(provider),
    repairIssuesSha256: correctionFeedbackSha256(session.repairIssues), addedArtifactIds: added.map(a => a.id), addedArtifactBytes: Buffer.byteLength(JSON.stringify(added)),
    ...(attempt.kind === "scientific_repair" ? { sourceResponse: source.response! } : {}) };
}
