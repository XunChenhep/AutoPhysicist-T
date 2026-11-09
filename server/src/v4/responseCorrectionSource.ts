import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { V4Attempt, V4Session } from "./types.js";
import { effectiveManualProvider, fingerprintForSession } from "./contract.js";
import { hasResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import { protocolAdoptionCorrectionSourceMatches } from "./protocolAdoptionCorrection.js";
import { validMaintenanceStageRecoveries } from "./maintenanceStageRecovery.js";
import { rejectedScientificPatchBaseline } from "./scientificCorrectionPatch.js";
import { parseCompactAssessment } from "./compactAssessmentJson.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256,
  type SameStageCorrectionSource } from "./sameStageCorrection.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

/** Derive authority from durable history, never from an API-authored capacity claim. */
export function responseCorrectionSource(session: V4Session, attempt: V4Attempt): SameStageCorrectionSource | undefined {
  if (!hasResponseRecoveryPolicy(session) || attempt.kind !== "format_repair" || !session.repairIssues.length
    || session.contextRecoveryLimit?.stageId === attempt.stageId || attempt.inputFingerprint !== fingerprintForSession(session)) return undefined;
  const currentIndex = session.attempts.findIndex(row => row.id === attempt.id);
  const preceding = currentIndex < 0 ? session.attempts : session.attempts.slice(0, currentIndex);
  const grant = session.maintenanceStageRecoveries?.filter(row => row.stageId === attempt.stageId
    && row.previousAttemptCount < preceding.length).at(-1);
  // An explicit grant opens one new format window, not another window for an old
  // prepared request. Its source must still be the immediate, newly authored,
  // same-fingerprint rejection; no older response gains capacity credit.
  const boundary = grant && validMaintenanceStageRecoveries(session) ? grant.previousAttemptCount : 0;
  const previous = preceding.slice(boundary).filter(row => row.stageId === attempt.stageId);
  const source = previous.at(-1), prepared = source?.preparedInput, provider = effectiveManualProvider(session);
  // An unknown/failed intervening attempt cannot borrow an older completed answer.
  if (!source || source.status !== "rejected" || previous.some(row => row.kind === "format_repair")
    || !prepared || !provider || !source.response?.trim() || source.responseSha256 !== sha(source.response)
    || prepared.promptSha256 !== sha(prepared.prompt) || prepared.inputBytes !== Buffer.byteLength(prepared.prompt)
    || (source.inputFingerprint !== attempt.inputFingerprint && !protocolAdoptionCorrectionSourceMatches(session, attempt, source))
    || source.modelId !== attempt.modelId || source.modelId !== provider.modelId
    || !isDeepStrictEqual(source.subject, attempt.subject)
    || prepared.contextTokens !== provider.contextTokens || prepared.maxOutputTokens !== provider.maxOutputTokens
    || prepared.safetyTokens !== provider.safetyTokens) return undefined;
  const nativeScientificBaseline = rejectedScientificPatchBaseline(source, session.artifacts, session);
  if (!nativeScientificBaseline) {
    // An invalid authored scientific patch remains in history but is not a
    // complete format baseline. No partial patch can replace its inherited work.
    let isScientificPatch = false;
    try { isScientificPatch = Object.hasOwn(parseCompactAssessment(source.response), "scientificPatch"); } catch { /* Ordinary raw syntax repair retains its old route. */ }
    if (isScientificPatch) return undefined;
  }
  return { sourceAttemptId: source.id, sourcePromptSha256: prepared.promptSha256, sourceInputBytes: prepared.inputBytes,
    sourceResponseSha256: source.responseSha256, sourceResponse: source.response,
    inputFingerprint: attempt.inputFingerprint, stageId: attempt.stageId, modelId: attempt.modelId,
    repairIssuesSha256: correctionFeedbackSha256(session.repairIssues), authoritySha256: correctionAuthoritiesSha256(session.artifacts),
    providerSha256: correctionProviderSha256(provider), ...(nativeScientificBaseline ? { nativeScientificBaseline } : {}) };
}
