import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { MODEL_CAPACITY_POLICY, MODEL_CAPACITY_REQUEST_BYTES } from "../../../shared/model-capacity.mjs";
import { PROVIDER_INPUT_ADMISSION_BINDING, hasProviderInputAdmission } from "./providerInputAdmission.js";
import type { V4ProviderRequest, V4Session } from "./types.js";
import type { V4PreparedInput, ContextAdmission } from "./stageProtocol.js";
import { sameStageCorrectionAdmission, validSameStageCorrectionAdmission } from "./sameStageCorrection.js";
import { stageContinuationAdmission, validStageContinuationAdmission } from "./stageContinuityAdmission.js";
import { requestMaintenanceContextProbe, validMaintenanceContextProbe } from "./maintenanceContextProbe.js";
export const CONTEXT_ADMISSION_POLICY = Object.freeze(WORKFLOW_DEFINITION.contextAdmissionPolicy);
export const CONTEXT_ADMISSION_BINDING = Object.freeze({ version: CONTEXT_ADMISSION_POLICY.version,
  sha256: createHash("sha256").update(JSON.stringify(CONTEXT_ADMISSION_POLICY)).digest("hex") });
export const contextAdmissionHash = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const validContextAdmissionPolicy = (v: unknown) => v === undefined || isDeepStrictEqual(v, CONTEXT_ADMISSION_BINDING);
export function hasContextAdmissionPolicy(v: { contextAdmissionPolicy?: unknown }): boolean {
  if (!validContextAdmissionPolicy(v.contextAdmissionPolicy)) throw new TypeError("Unknown context admission policy; no implicit migration.");
  return v.contextAdmissionPolicy !== undefined;
}
export function admissionRecord(request: V4ProviderRequest, prompt: string, fallback: ContextAdmission["fallback"] = "not_needed", requests = 0, material = 0): ContextAdmission | undefined {
  if (hasProviderInputAdmission(request)) return { policy: { ...PROVIDER_INPUT_ADMISSION_BINDING }, mode: "provider_enforced_input",
    attemptId: request.attemptId, stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    promptSha256: createHash("sha256").update(prompt).digest("hex"), fallback: "not_needed", fallbackRequests: 0, fallbackMaterialAccess: 0,
    notice: "Complete input is sent for provider-enforced context admission. UTF-8 bytes are informational, not measured tokens or proof of fit. Output, request/time and transport safeguards remain bound. Only an actual provider length rejection triggers complete-input recovery; no identical resend, truncation or quota refund." };
  if (!hasContextAdmissionPolicy(request)) return undefined;
  const risk = Buffer.byteLength(prompt) > CONTEXT_ADMISSION_POLICY.softInputBytes;
  const maintenanceProbe = risk ? requestMaintenanceContextProbe(request) : undefined;
  if (maintenanceProbe) return { policy: { ...CONTEXT_ADMISSION_BINDING }, mode: "bounded_risk_probe",
    attemptId: request.attemptId, stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    promptSha256: createHash("sha256").update(prompt).digest("hex"), fallback: "operator_pause", fallbackRequests: 0, fallbackMaterialAccess: 0,
    maintenanceProbe: structuredClone(maintenanceProbe),
    notice: "Explicit one-request maintenance byte-risk probe within the unchanged fixed model capacity and double-byte hard limit. The earlier stage probe remains spent. Provider rejection or uncertain dispatch requires operator pause, not automatic retry, another call, evidence truncation or quota refund." };
  const correction = risk ? sameStageCorrectionAdmission(request, prompt) : null;
  const continuation = risk ? stageContinuationAdmission(request, prompt) : null;
  if (continuation) return { policy: { ...CONTEXT_ADMISSION_BINDING }, mode: "bounded_stage_continuation",
    attemptId: request.attemptId, stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    promptSha256: createHash("sha256").update(prompt).digest("hex"), fallback: "forward_limited_report", fallbackRequests: 0, fallbackMaterialAccess: 0,
    stageContinuation: continuation,
    notice: "Bounded same-stage material/scientific continuation under its original counted allowance. Complete frozen authorities retained; bytes are not measured tokens or proof of provider fit. No new quota or identical length-rejection resend." };
  if (correction) return { policy: { ...CONTEXT_ADMISSION_BINDING }, mode: "bounded_same_stage_correction",
    attemptId: request.attemptId, stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    promptSha256: createHash("sha256").update(prompt).digest("hex"), fallback: "forward_limited_report", fallbackRequests: 0, fallbackMaterialAccess: 0,
    responseRecovery: correction,
    notice: "Complete same-stage format correction admitted under its original counted allowance. The rejected response is not accepted evidence. Bytes are not measured tokens or proof of provider fit; no capacity increase, new quota or length-rejection replay." };
  return { policy: { ...CONTEXT_ADMISSION_BINDING }, mode: risk ? "bounded_risk_probe" : "byte_bound_within_budget",
    attemptId: request.attemptId, stageId: request.stageId, inputFingerprint: request.inputFingerprint,
    promptSha256: createHash("sha256").update(prompt).digest("hex"), fallback, fallbackRequests: requests, fallbackMaterialAccess: material,
    notice: risk ? "Complete input admitted under a counted byte-risk exception. Bytes are NOT measured tokens or proof of provider fit. No capacity increase, evidence truncation or quota refund."
      : "Conservative byte bound within the fixed input budget; not measured token usage." };
}
/** Shared preparation/controller/wire admission. Historical records keep the old hard check. */
export function validInputAdmission(input: Pick<V4PreparedInput, "inputBytes" | "inputTokenUpperBound" | "contextTokens" | "maxOutputTokens" | "safetyTokens" | "promptSha256" | "contextAdmission">): boolean {
  const a = input.contextAdmission, total = input.inputTokenUpperBound + input.maxOutputTokens + input.safetyTokens;
  if (!a) return total <= input.contextTokens;
  if (a.mode === "provider_enforced_input") return isDeepStrictEqual(a.policy, PROVIDER_INPUT_ADMISSION_BINDING)
    && a.promptSha256 === input.promptSha256 && /^[a-f0-9]{64}$/.test(a.promptSha256)
    && typeof a.attemptId === "string" && !!a.attemptId && typeof a.stageId === "string" && !!a.stageId
    && /^[a-f0-9]{64}$/.test(a.inputFingerprint) && a.fallback === "not_needed" && a.fallbackRequests === 0 && a.fallbackMaterialAccess === 0
    && typeof a.notice === "string" && !!a.notice && a.responseRecovery === undefined && a.stageContinuation === undefined && a.maintenanceProbe === undefined
    && Number.isSafeInteger(input.inputBytes) && input.inputBytes > 0 && input.inputBytes <= MODEL_CAPACITY_REQUEST_BYTES
    && input.inputTokenUpperBound === input.inputBytes && Number.isSafeInteger(input.contextTokens) && input.contextTokens > 0
    && Number.isSafeInteger(input.maxOutputTokens) && input.maxOutputTokens > 0 && Number.isSafeInteger(input.safetyTokens) && input.safetyTokens >= 0
    && input.maxOutputTokens + input.safetyTokens < input.contextTokens;
  if (!isDeepStrictEqual(a.policy, CONTEXT_ADMISSION_BINDING) || a.promptSha256 !== input.promptSha256
    || typeof a.attemptId !== "string" || !a.attemptId || typeof a.stageId !== "string" || !a.stageId
    || !/^[a-f0-9]{64}$/.test(a.inputFingerprint) || !Number.isSafeInteger(a.fallbackRequests) || a.fallbackRequests < 0
    || !Number.isSafeInteger(a.fallbackMaterialAccess) || a.fallbackMaterialAccess < 0 || typeof a.notice !== "string" || !a.notice
    || input.inputBytes !== input.inputTokenUpperBound) return false;
  if (a.maintenanceProbe !== undefined) return a.mode === "bounded_risk_probe" && a.fallback === "operator_pause"
    && a.fallbackRequests === 0 && a.fallbackMaterialAccess === 0 && a.responseRecovery === undefined && a.stageContinuation === undefined
    && validMaintenanceContextProbe(a.maintenanceProbe) && a.maintenanceProbe.attemptId === a.attemptId
    && a.maintenanceProbe.stageId === a.stageId && a.maintenanceProbe.inputFingerprint === a.inputFingerprint
    && input.inputBytes > CONTEXT_ADMISSION_POLICY.softInputBytes && input.inputBytes <= CONTEXT_ADMISSION_POLICY.splitInputBytes
    && input.contextTokens === MODEL_CAPACITY_POLICY.contextTokens && input.maxOutputTokens === MODEL_CAPACITY_POLICY.maxOutputTokens
    && input.safetyTokens === MODEL_CAPACITY_POLICY.safetyTokens;
  if (a.mode === "bounded_stage_continuation") return input.inputBytes > CONTEXT_ADMISSION_POLICY.softInputBytes
    && input.contextTokens === MODEL_CAPACITY_POLICY.contextTokens && input.maxOutputTokens === MODEL_CAPACITY_POLICY.maxOutputTokens
    && input.safetyTokens === MODEL_CAPACITY_POLICY.safetyTokens && a.fallback === "forward_limited_report"
    && a.fallbackRequests === 0 && a.fallbackMaterialAccess === 0 && a.responseRecovery === undefined
    && validStageContinuationAdmission(a.stageContinuation, input.inputBytes);
  if (a.stageContinuation !== undefined) return false;
  if (a.mode === "bounded_same_stage_correction") return input.inputBytes > CONTEXT_ADMISSION_POLICY.softInputBytes
    && input.contextTokens === MODEL_CAPACITY_POLICY.contextTokens && input.maxOutputTokens === MODEL_CAPACITY_POLICY.maxOutputTokens
    && input.safetyTokens === MODEL_CAPACITY_POLICY.safetyTokens && a.fallback === "forward_limited_report"
    && a.fallbackRequests === 0 && a.fallbackMaterialAccess === 0 && validSameStageCorrectionAdmission(a.responseRecovery, input.inputBytes);
  if (a.responseRecovery !== undefined) return false;
  if (a.mode === "byte_bound_within_budget") return a.fallback === "not_needed" && total <= input.contextTokens;
  return a.mode === "bounded_risk_probe" && input.inputBytes > CONTEXT_ADMISSION_POLICY.softInputBytes
    && input.inputBytes <= CONTEXT_ADMISSION_POLICY.splitInputBytes && input.contextTokens === MODEL_CAPACITY_POLICY.contextTokens
    && input.maxOutputTokens === MODEL_CAPACITY_POLICY.maxOutputTokens && input.safetyTokens === MODEL_CAPACITY_POLICY.safetyTokens
    && (a.fallback === "complete_output_reading" && a.fallbackRequests >= 2 && a.fallbackMaterialAccess === a.fallbackRequests
      || a.fallback === "forward_limited_report" && a.fallbackRequests === 0 && a.fallbackMaterialAccess === 0);
}
export function validContextAdmissionSession(s: V4Session): boolean {
  if (!validContextAdmissionPolicy(s.contextAdmissionPolicy)) return false;
  const a = s.contextAdmissionAdoption;
  return !a || hasContextAdmissionPolicy(s) && a.schemaVersion === "v4-context-admission-adoption-v1"
    && Number.isSafeInteger(a.previousRevision) && a.previousRevision >= 0 && a.previousRevision < s.revision
    && Number.isSafeInteger(a.adoptedAt) && a.adoptedAt >= s.createdAt
    && /^[a-f0-9]{64}$/.test(a.previousSessionSha256) && /^[a-f0-9]{64}$/.test(a.requestIdSha256);
}
