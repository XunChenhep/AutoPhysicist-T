import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import type { V4ProviderRequest } from "./types.js";
import type { StageContinuationAdmission, StageContinuationSource } from "./stageContinuityTypes.js";
import { hasStageContinuityPolicy, STAGE_CONTINUITY_BINDING, STAGE_CONTINUITY_POLICY } from "./stageContinuityPolicy.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256 } from "./sameStageCorrection.js";
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const sha = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const integer = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const sourceKeys = ["sourceAttemptId", "sourcePromptSha256", "sourceInputBytes", "sourceResponseSha256", "sourceInputFingerprint",
  "baselineAttemptId", "baselineInputBytes", "baselinePromptSha256", "stageId", "inputFingerprint", "modelId", "kind", "authoritySha256",
  "providerSha256", "repairIssuesSha256", "addedArtifactIds", "addedArtifactBytes"];
function validSource(value: StageContinuationSource): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && isDeepStrictEqual(Object.keys(value).sort(), [...sourceKeys, ...(value.kind === "scientific_repair" ? ["sourceResponse"] : [])].sort())
    && [value.sourceAttemptId, value.baselineAttemptId, value.stageId, value.modelId].every(v => typeof v === "string" && !!v.trim())
    && [value.sourcePromptSha256, value.sourceResponseSha256, value.sourceInputFingerprint, value.baselinePromptSha256,
      value.inputFingerprint, value.authoritySha256, value.providerSha256, value.repairIssuesSha256].every(sha)
    && [value.sourceInputBytes, value.baselineInputBytes, value.addedArtifactBytes].every(integer)
    && value.sourceInputBytes > 0 && value.baselineInputBytes >= value.sourceInputBytes
    && value.baselineInputBytes <= STAGE_CONTINUITY_POLICY.maximumInputBytes
    && Array.isArray(value.addedArtifactIds) && value.addedArtifactIds.every(id => typeof id === "string" && !!id)
    && new Set(value.addedArtifactIds).size === value.addedArtifactIds.length
    && (value.kind === "artifact_access" && value.sourceResponse === undefined && value.addedArtifactIds.length > 0
      || value.kind === "scientific_repair" && !value.addedArtifactIds.length && value.addedArtifactBytes === 2
        && typeof value.sourceResponse === "string" && !!value.sourceResponse.trim() && hash(value.sourceResponse) === value.sourceResponseSha256);
}
/** Transport metadata only; controller rederives the source from immutable history. */
export function validStageContinuationAdmission(value: unknown, inputBytes: number): value is StageContinuationAdmission {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join() !== "inputBytes,policy,source") return false;
  const admission = value as StageContinuationAdmission, source = admission.source;
  return isDeepStrictEqual(admission.policy, STAGE_CONTINUITY_BINDING) && validSource(source)
    && integer(inputBytes) && inputBytes > 0 && admission.inputBytes === inputBytes
    && inputBytes <= STAGE_CONTINUITY_POLICY.maximumInputBytes
    && inputBytes <= source.baselineInputBytes + source.addedArtifactBytes + STAGE_CONTINUITY_POLICY.maximumAdditionalInstructionBytes
      + (source.sourceResponse === undefined ? 0 : Buffer.byteLength(JSON.stringify(source.sourceResponse)));
}
export function stageContinuationAdmission(request: V4ProviderRequest, prompt: string): StageContinuationAdmission | null {
  const source = request.stageContinuation;
  if (!source) return null;
  if (!hasStageContinuityPolicy(request) || !validSource(source) || !request.manualProvider
    || request.kind !== source.kind || request.stageId !== source.stageId || request.modelId !== source.modelId
    || request.attemptId === source.sourceAttemptId || request.inputFingerprint !== source.inputFingerprint
    || correctionAuthoritiesSha256(request.artifacts) !== source.authoritySha256
    || correctionProviderSha256(request.manualProvider) !== source.providerSha256
    || correctionFeedbackSha256(request.repairIssues) !== source.repairIssuesSha256)
    throw new TypeError("Stage continuation differs from the exact completed source, frozen authorities, provider or feedback.");
  if (request.contextRecoveryLimit?.stageId === request.stageId) return null;
  if (source.kind === "scientific_repair" && (!prompt.includes(JSON.stringify(source.sourceResponse)) || !prompt.includes(JSON.stringify(request.repairIssues))))
    throw new TypeError("Scientific correction must retain its complete unaccepted answer and exact feedback.");
  const admission: StageContinuationAdmission = { policy: { ...STAGE_CONTINUITY_BINDING }, source, inputBytes: Buffer.byteLength(prompt) };
  return validStageContinuationAdmission(admission, admission.inputBytes) ? admission : null;
}
export function stageContinuationGuidance(request: V4ProviderRequest): string[] {
  if (!hasStageContinuityPolicy(request)) return [];
  const source = request.stageContinuation;
  return ["SAME-STAGE CONTINUITY: completed tool/reading follow-ups and justified retry_current scientific corrections retain their original counted allowances. The byte warning is not a measured token limit or proof of real-provider fit. No extra calls, upstream edits, automatic support or identical resend after a known provider length rejection are authorized. Plan all material reading AND one actual final judgment within the remaining original allowance. Downloaded, stored, admitted and read are separate facts; unavailable reading must be disclosed, never relabelled provider failure.",
    ...(source?.kind === "scientific_repair" ? [`SCIENTIFIC CORRECTION ROUND ${JSON.stringify({ sourceAttemptId: source.sourceAttemptId,
      sourceResponseSha256: source.sourceResponseSha256,
      ...(request.rejectedResponseDiagnostic?.response === source.sourceResponse
        && request.rejectedResponseDiagnostic?.responseSha256 === source.sourceResponseSha256
        ? { originalUnacceptedResponseLocation: "REJECTED_RESPONSE_DIAGNOSTIC.response (complete exact original, not duplicated)" }
        : { originalUnacceptedResponse: source.sourceResponse }),
      ...(request.rejectedResponseDiagnostic?.scientificRepairHistory ? {
        earlierUnacceptedResponsesLocation: "REJECTED_RESPONSE_DIAGNOSTIC.scientificRepairHistory.previousResponses (exact complete prior answers and patches; read all, do not treat the latest small patch as the full scientific argument)",
      } : {}), repairIssues: request.repairIssues,
      instruction: "Correct only this stage's still-unaccepted work against unchanged frozen authorities. Return the current response template, preserving adverse findings. The previous answer is diagnostic, not accepted evidence." })}`] : [])];
}
