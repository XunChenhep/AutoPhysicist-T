import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { RESPONSE_RECOVERY_BINDING, RESPONSE_RECOVERY_POLICY, hasResponseRecoveryPolicy } from "./responseRecoveryPolicy.js";
import type { V4Artifact, V4ManualProviderConfig, V4ProviderRequest } from "./types.js";

import type { SameStageCorrectionAdmission } from "./responseRecoveryTypes.js";
export type { SameStageCorrectionAdmission, SameStageCorrectionSource } from "./responseRecoveryTypes.js";

const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
export const correctionAuthoritiesSha256 = (artifacts: V4Artifact[]) => hash(JSON.stringify(artifacts));
export const correctionProviderSha256 = (provider: V4ManualProviderConfig) => hash(JSON.stringify(provider));
export const correctionFeedbackSha256 = (issues: string[]) => hash(JSON.stringify(issues));
const sha256 = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const positiveInteger = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const admissionKeys = ["policy", "sourceAttemptId", "sourcePromptSha256", "sourceInputBytes", "sourceResponseSha256",
  "sourceResponseEncodedBytes", "authoritySha256", "providerSha256", "repairIssuesSha256", "addedInputBytes"].sort();
const sourceKeys = ["sourceAttemptId", "sourcePromptSha256", "sourceInputBytes", "sourceResponseSha256", "sourceResponse",
  "inputFingerprint", "stageId", "modelId", "repairIssuesSha256", "authoritySha256", "providerSha256"].sort();

/** Wire checks only. The controller separately recomputes this metadata from durable
 * rejected history; self-supplied hashes cannot authorize a correction request. */
export function validSameStageCorrectionAdmission(value: unknown, inputBytes: number): value is SameStageCorrectionAdmission {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || !isDeepStrictEqual(Object.keys(value).sort(), admissionKeys)) return false;
  const a = value as SameStageCorrectionAdmission;
  return isDeepStrictEqual(a.policy, RESPONSE_RECOVERY_BINDING)
    && typeof a.sourceAttemptId === "string" && !!a.sourceAttemptId.trim()
    && [a.sourcePromptSha256, a.sourceResponseSha256, a.authoritySha256, a.providerSha256, a.repairIssuesSha256].every(sha256)
    && positiveInteger(a.sourceInputBytes) && a.sourceInputBytes <= RESPONSE_RECOVERY_POLICY.maximumCorrectionInputBytes
    && positiveInteger(a.sourceResponseEncodedBytes) && a.sourceResponseEncodedBytes <= RESPONSE_RECOVERY_POLICY.maximumCorrectionInputBytes
    && Number.isSafeInteger(inputBytes) && inputBytes > 0 && inputBytes <= RESPONSE_RECOVERY_POLICY.maximumCorrectionInputBytes
    && Number.isSafeInteger(a.addedInputBytes) && a.addedInputBytes === Math.max(0, inputBytes - a.sourceInputBytes)
    && Number.isSafeInteger(a.sourceResponseEncodedBytes + RESPONSE_RECOVERY_POLICY.maximumCorrectionAddedBytes)
    && a.addedInputBytes <= a.sourceResponseEncodedBytes + RESPONSE_RECOVERY_POLICY.maximumCorrectionAddedBytes;
}

/** Does not reserve a call, increase quotas, alter evidence or forgive failed fit.
 * A missing lawful source simply leaves the original bounded recovery path intact. */
export function sameStageCorrectionAdmission(request: V4ProviderRequest, prompt: string): SameStageCorrectionAdmission | null {
  const bound = hasResponseRecoveryPolicy(request), source = request.responseCorrection;
  if (!source) return null;
  if (!bound || !source || typeof source !== "object" || Array.isArray(source)
    || !isDeepStrictEqual(Object.keys(source).filter(key => key !== "nativeScientificBaseline").sort(), sourceKeys))
    throw new TypeError("Same-stage correction requires its exact new-session policy and complete source binding.");
  if (source.nativeScientificBaseline !== undefined) {
    const baseline = source.nativeScientificBaseline;
    if (!baseline || !isDeepStrictEqual(Object.keys(baseline).sort(), ["schemaVersion", "sourceAttemptId", "sourceResponseSha256", "sourcePreparedPromptSha256", "scientificCorrectionSha256", "bodySha256", "body"].sort())
      || baseline.schemaVersion !== "v4-rejected-scientific-patch-baseline-v1" || baseline.sourceAttemptId !== source.sourceAttemptId
      || baseline.sourceResponseSha256 !== source.sourceResponseSha256 || baseline.sourcePreparedPromptSha256 !== source.sourcePromptSha256
      || !sha256(baseline.scientificCorrectionSha256) || !baseline.body || typeof baseline.body !== "object" || Array.isArray(baseline.body)
      || baseline.bodySha256 !== hash(JSON.stringify(baseline.body)) || !prompt.includes(JSON.stringify(baseline)))
      throw new TypeError("Rejected scientific patch requires its complete exact engine-reconstructed native baseline in the current prompt.");
  }
  if (request.kind !== "format_repair" || !request.manualProvider || source.sourceAttemptId === request.attemptId
    || typeof source.sourceAttemptId !== "string" || !source.sourceAttemptId.trim()
    || !positiveInteger(source.sourceInputBytes) || source.sourceInputBytes > RESPONSE_RECOVERY_POLICY.maximumCorrectionInputBytes
    || ![source.sourcePromptSha256, source.sourceResponseSha256, source.inputFingerprint,
      source.repairIssuesSha256, source.authoritySha256, source.providerSha256].every(sha256)
    || typeof source.sourceResponse !== "string" || !source.sourceResponse.trim()
    || hash(source.sourceResponse) !== source.sourceResponseSha256
    || source.stageId !== request.stageId || source.inputFingerprint !== request.inputFingerprint || source.modelId !== request.modelId
    || source.providerSha256 !== correctionProviderSha256(request.manualProvider)
    || source.authoritySha256 !== correctionAuthoritiesSha256(request.artifacts)
    || !Array.isArray(request.repairIssues) || !request.repairIssues.length
    || request.repairIssues.some(issue => typeof issue !== "string")
    || source.repairIssuesSha256 !== correctionFeedbackSha256(request.repairIssues))
    throw new TypeError("Same-stage correction source differs from its complete rejected response or immutable request authorities.");
  // A known length rejection is a smaller recovery target, never proof of fit.
  if (request.contextRecoveryLimit?.stageId === request.stageId) return null;
  const encodedResponse = JSON.stringify(source.sourceResponse), encodedFeedback = JSON.stringify(request.repairIssues);
  if (!prompt.includes(encodedResponse) || !prompt.includes(encodedFeedback))
    throw new TypeError("Same-stage correction prompt must include the complete rejected response and exact repair feedback.");
  if (Buffer.byteLength(encodedFeedback) > RESPONSE_RECOVERY_POLICY.maximumCorrectionAddedBytes) return null;
  const inputBytes = Buffer.byteLength(prompt), admission: SameStageCorrectionAdmission = {
    policy: { ...RESPONSE_RECOVERY_BINDING }, sourceAttemptId: source.sourceAttemptId,
    sourcePromptSha256: source.sourcePromptSha256, sourceInputBytes: source.sourceInputBytes,
    sourceResponseSha256: source.sourceResponseSha256, sourceResponseEncodedBytes: Buffer.byteLength(encodedResponse),
    authoritySha256: source.authoritySha256, providerSha256: source.providerSha256,
    repairIssuesSha256: source.repairIssuesSha256, addedInputBytes: Math.max(0, inputBytes - source.sourceInputBytes),
  };
  return validSameStageCorrectionAdmission(admission, inputBytes) ? admission : null;
}
