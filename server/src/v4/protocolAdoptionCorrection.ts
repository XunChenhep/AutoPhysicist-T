import type { V4Attempt, V4Session } from "./types.js";
import { fingerprintForSession } from "./contract.js";
import { DATA_DERIVATION_ASSESSMENT_POLICY } from "./dataDerivationAssessmentPolicy.js";
import { validDataDerivationAssessmentAdoptionSession } from "./dataDerivationAssessmentAdoption.js";

/** A receipt may bridge only its last, still-rejected legacy answer into the
 * first following correction. This does not alter either immutable request,
 * confer scientific acceptance or grant an additional call. Callers retain
 * their complete-response, provider, subject and evidence integrity checks. */
export function protocolAdoptionCorrectionSourceMatches(session: V4Session, attempt: V4Attempt, source: V4Attempt): boolean {
  const receipt = session.dataDerivationAssessmentAdoption;
  if (!receipt || !validDataDerivationAssessmentAdoptionSession(session)
    || !["format_repair", "scientific_repair"].includes(attempt.kind)
    || source.status !== "rejected" || source.id === attempt.id
    || source.stageId !== attempt.stageId || session.stageId !== attempt.stageId || receipt.stageId !== attempt.stageId
    || !(DATA_DERIVATION_ASSESSMENT_POLICY.stageIds as readonly string[]).includes(attempt.stageId)
    || receipt.previousAttemptIds.at(-1) !== source.id || receipt.previousAttemptIds.includes(attempt.id)) return false;
  const currentIndex = session.attempts.findIndex(row => row.id === attempt.id);
  const preceding = currentIndex < 0 ? session.attempts : session.attempts.slice(0, currentIndex);
  // Check global history, not only this stage: no intervening rejected, failed,
  // cancelled or other-stage request can borrow the old adoption boundary.
  if (preceding.length !== receipt.previousAttemptIds.length || preceding.at(-1)?.id !== source.id) return false;
  try {
    const legacy = { ...session }; delete legacy.dataDerivationAssessmentAdoption;
    return attempt.inputFingerprint === fingerprintForSession(session)
      && source.inputFingerprint === fingerprintForSession(legacy);
  } catch { return false; }
}
