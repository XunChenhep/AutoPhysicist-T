import type { V4Session } from "./types.js";
import { DATA_DERIVATION_ASSESSMENT_STAGES } from "./dataDerivationAssessmentProtocol.js";

/** Read-only compatibility notice. Never adopts, dispatches, retries or edits a record. */
export function dataDerivationProtocolGuidance(session: V4Session): string | null {
  if (session.stageProtocolId !== "manual-research-v1" || session.terminal || session.forwardCompletion
    || session.dataDerivationAssessmentPolicy || session.dataDerivationAssessmentAdoption
    || !DATA_DERIVATION_ASSESSMENT_STAGES.some(id => id === session.stageId)) return null;
  return "Compatibility notice: this project still uses the earlier Data & Derivation answer format. The simplified interface has not been adopted for this project. Reloading alone does not change its saved protocol. Pause at an idle checkpoint before an explicit compatibility upgrade; eligibility must be checked first. This notice does not retry a request or change an accepted result.";
}
