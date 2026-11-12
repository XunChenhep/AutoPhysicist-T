import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { MODEL_CAPACITY_POLICY } from "../../../shared/model-capacity.mjs";
import { effectiveManualProvider, fingerprintForSession, manualProviderHash, subjectForSession } from "./contract.js";
import { MAINTENANCE_CONTEXT_PROBE_BINDING, SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID,
  validMaintenanceStageRecoveries } from "./maintenanceStageRecovery.js";
import type { V4Attempt, V4ProviderRequest, V4Session } from "./types.js";
import type { MaintenanceContextProbe } from "./responseRecoveryTypes.js";
export type { MaintenanceContextProbe } from "./responseRecoveryTypes.js";

export const MAINTENANCE_CONTEXT_PROBE_POLICY = Object.freeze(WORKFLOW_DEFINITION.scientificRoutingMaintenancePolicy.contextProbePolicy);
export { MAINTENANCE_CONTEXT_PROBE_BINDING } from "./maintenanceStageRecovery.js";
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const SHA = /^[a-f0-9]{64}$/;
const keys = "attemptId,formatCallsBefore,inputFingerprint,kind,maintenancePolicyId,maintenanceReceiptSha256,modelId,policy,previousAttemptCount,previousRevision,previousSessionSha256,providerSha256,schemaVersion,scientificCallsBefore,sessionId,sourceAttemptId,stageId,stageRequestsBefore,subject";

/** Wire validation is structural only. The controller additionally rederives the
 * complete proof from the immutable grant and the exact attempt position. */
export function validMaintenanceContextProbe(value: unknown): value is MaintenanceContextProbe {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as MaintenanceContextProbe;
  return Object.keys(p).sort().join() === keys && p.schemaVersion === "v4-maintenance-context-probe-v1"
    && isDeepStrictEqual(p.policy, MAINTENANCE_CONTEXT_PROBE_BINDING) && p.kind === "scientific_repair"
    && p.maintenancePolicyId === SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID
    && (WORKFLOW_DEFINITION.scientificRoutingMaintenancePolicy.allowedStageIds as readonly string[]).includes(p.stageId)
    && [p.sessionId, p.attemptId, p.modelId, p.sourceAttemptId].every(v => typeof v === "string" && !!v.trim())
    && [p.inputFingerprint, p.maintenanceReceiptSha256, p.previousSessionSha256, p.providerSha256].every(v => typeof v === "string" && SHA.test(v))
    && [p.previousRevision, p.previousAttemptCount, p.stageRequestsBefore, p.scientificCallsBefore, p.formatCallsBefore].every(v => Number.isSafeInteger(v) && v >= 0)
    && p.previousAttemptCount > 0 && p.stageRequestsBefore >= 1 + p.scientificCallsBefore + p.formatCallsBefore
    && !!p.subject && Object.keys(p.subject).sort().join() === "artifactId,kind"
    && typeof p.subject.kind === "string" && !!p.subject.kind && typeof p.subject.artifactId === "string" && !!p.subject.artifactId;
}

/** Only one new preparation, or its identical saved request, may use the grant.
 * No stage-risk flag, call counter, clock or historical prepared input is reset. */
export function maintenanceContextProbeFor(session: V4Session, attempt: V4Attempt): MaintenanceContextProbe | undefined {
  const marked = attempt.preparedInput?.contextAdmission?.maintenanceProbe;
  const unavailable = () => { if (marked !== undefined) throw new TypeError("Maintenance context probe lost its exact grant, attempt, counters or frozen input binding."); return undefined; };
  // Historical preparation remains historical even if a grant now exists.
  if (attempt.preparedInput && marked === undefined) return undefined;
  const grant = session.maintenanceStageRecoveries?.find(item => item.policyId === SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID && item.stageId === attempt.stageId);
  if (!grant || !isDeepStrictEqual(grant.contextProbeAuthorization, MAINTENANCE_CONTEXT_PROBE_BINDING)
    || !validMaintenanceStageRecoveries(session) || attempt.kind !== "scientific_repair" || session.stageId !== attempt.stageId
    || session.terminal || session.pendingWorkspaceTool || session.contextRecoveryLimit?.stageId === attempt.stageId
    || session.artifacts.length !== grant.sourceArtifactCount + 1 || attempt.inputFingerprint !== fingerprintForSession(session)
    || attempt.modelId !== grant.sourceModelId || !isDeepStrictEqual(attempt.subject, subjectForSession(session))) return unavailable();
  const index = session.attempts.findIndex(row => row.id === attempt.id), reserved = index >= 0 ? 1 : 0;
  const prior = index < 0 ? session.attempts : session.attempts.slice(0, index);
  const state = session.stages[attempt.stageId], provider = effectiveManualProvider(session);
  if (prior.length !== grant.previousAttemptCount || prior.at(-1)?.id !== grant.sourceAttemptId
    || index >= 0 && session.attempts.length !== index + 1
    || !state || state.requests !== grant.sharedStageRequestAllowance!.requestsAtAdmission + reserved
    || state.calls.scientific_repair !== grant.callsAtAdmission.scientific_repair + reserved
    || state.calls.format_repair !== grant.callsAtAdmission.format_repair
    || !provider || provider.modelId !== attempt.modelId || provider.contextTokens !== MODEL_CAPACITY_POLICY.contextTokens
    || provider.maxOutputTokens !== MODEL_CAPACITY_POLICY.maxOutputTokens || provider.safetyTokens !== MODEL_CAPACITY_POLICY.safetyTokens
    || session.stageStopBoundary?.afterStageId !== WORKFLOW_DEFINITION.scientificRoutingMaintenancePolicy.stopAfterStageId) return unavailable();
  const proof: MaintenanceContextProbe = { schemaVersion: "v4-maintenance-context-probe-v1", policy: { ...MAINTENANCE_CONTEXT_PROBE_BINDING },
    sessionId: session.id, attemptId: attempt.id, stageId: attempt.stageId, kind: "scientific_repair", modelId: attempt.modelId,
    subject: structuredClone(attempt.subject), inputFingerprint: attempt.inputFingerprint,
    maintenancePolicyId: grant.policyId, maintenanceReceiptSha256: sha(grant), previousSessionSha256: grant.previousSessionSha256,
    previousRevision: grant.previousRevision, previousAttemptCount: grant.previousAttemptCount, sourceAttemptId: grant.sourceAttemptId,
    stageRequestsBefore: grant.sharedStageRequestAllowance!.requestsAtAdmission, scientificCallsBefore: grant.callsAtAdmission.scientific_repair,
    formatCallsBefore: grant.callsAtAdmission.format_repair, providerSha256: manualProviderHash(provider) };
  if (!validMaintenanceContextProbe(proof) || marked !== undefined && !isDeepStrictEqual(marked, proof)) return unavailable();
  return proof;
}

/** An authored response has no route to this request-only capability. */
export function requestMaintenanceContextProbe(request: V4ProviderRequest): MaintenanceContextProbe | undefined {
  const proof = request.maintenanceContextProbe;
  if (proof === undefined) return undefined;
  if (!validMaintenanceContextProbe(proof) || proof.sessionId !== request.sessionId || proof.attemptId !== request.attemptId
    || proof.stageId !== request.stageId || proof.kind !== request.kind || proof.modelId !== request.modelId
    || proof.inputFingerprint !== request.inputFingerprint || !isDeepStrictEqual(proof.subject, request.subject)
    || !request.manualProvider || proof.providerSha256 !== manualProviderHash(request.manualProvider) || request.contextRecoveryLimit?.stageId === request.stageId
    || request.preparedInput && !isDeepStrictEqual(request.preparedInput.contextAdmission?.maintenanceProbe, proof))
    throw new TypeError("Maintenance context probe cannot transfer to another request, model or historical prepared input.");
  return proof;
}

/** Validate saved grants after subsequent forward progress without pretending
 * that today's stage or appended evidence was part of the original request. */
export function validMaintenanceContextProbeHistory(session: V4Session): boolean {
  if (Object.hasOwn(session, "__v4CompactStorage")) return true; // Payload blobs are checked again after hydration by the controller.
  return session.attempts.every((attempt, index) => {
    const prepared = attempt.preparedInput, admission = prepared?.contextAdmission, proof = admission?.maintenanceProbe;
    if (proof === undefined) return true;
    const grants = session.maintenanceStageRecoveries ?? [], grantIndex = grants.findIndex(row => sha(row) === proof.maintenanceReceiptSha256), grant = grants[grantIndex];
    if (!prepared || !admission || !validMaintenanceContextProbe(proof) || !grant || !validMaintenanceStageRecoveries(session)
      || !isDeepStrictEqual(grant.contextProbeAuthorization, proof.policy) || grant.policyId !== proof.maintenancePolicyId
      || proof.sessionId !== session.id || proof.attemptId !== attempt.id || proof.stageId !== attempt.stageId || proof.kind !== attempt.kind
      || proof.modelId !== attempt.modelId || proof.inputFingerprint !== attempt.inputFingerprint || !isDeepStrictEqual(proof.subject, attempt.subject)
      || grant.previousAttemptCount !== index || proof.previousAttemptCount !== index || proof.previousRevision !== grant.previousRevision
      || proof.previousSessionSha256 !== grant.previousSessionSha256 || proof.sourceAttemptId !== grant.sourceAttemptId
      || proof.stageRequestsBefore !== grant.sharedStageRequestAllowance?.requestsAtAdmission
      || proof.scientificCallsBefore !== grant.callsAtAdmission.scientific_repair || proof.formatCallsBefore !== grant.callsAtAdmission.format_repair
      || admission.mode !== "bounded_risk_probe" || admission.fallback !== "operator_pause" || admission.fallbackRequests !== 0 || admission.fallbackMaterialAccess !== 0
      || admission.responseRecovery !== undefined || admission.stageContinuation !== undefined
      || admission.attemptId !== attempt.id || admission.stageId !== attempt.stageId || admission.inputFingerprint !== attempt.inputFingerprint
      || prepared.promptSha256 !== createHash("sha256").update(prepared.prompt).digest("hex") || admission.promptSha256 !== prepared.promptSha256
      || prepared.inputBytes !== Buffer.byteLength(prepared.prompt) || prepared.inputTokenUpperBound !== prepared.inputBytes
      || prepared.inputBytes <= MAINTENANCE_CONTEXT_PROBE_POLICY.softInputBytes || prepared.inputBytes > MAINTENANCE_CONTEXT_PROBE_POLICY.hardInputBytes
      || prepared.contextTokens !== MODEL_CAPACITY_POLICY.contextTokens || prepared.maxOutputTokens !== MODEL_CAPACITY_POLICY.maxOutputTokens
      || prepared.safetyTokens !== MODEL_CAPACITY_POLICY.safetyTokens) return false;
    const provider = { modelId: attempt.modelId, contextTokens: prepared.contextTokens, maxOutputTokens: prepared.maxOutputTokens, safetyTokens: prepared.safetyTokens };
    const original: V4Session = { ...session, stageId: grant.stageId, artifacts: session.artifacts.slice(0, grant.sourceArtifactCount + 1),
      maintenanceStageRecoveries: grants.slice(0, grantIndex + 1),
      forwardCompletion: { outcome: "technical_stop", issues: session.forwardCompletion!.issues.slice(0, grant.sourceForwardIssueCount + 1) } };
    const recoveries = (session.unacceptedStageRecoveries ?? []).filter(row => row.previousAttemptCount < index);
    if (recoveries.length) original.unacceptedStageRecoveries = recoveries; else delete original.unacceptedStageRecoveries;
    return proof.providerSha256 === manualProviderHash(provider) && fingerprintForSession(original) === attempt.inputFingerprint;
  });
}

/** A saved fourth-grant request cannot acquire, drop or replace its proof later,
 * including when the prepared payload is represented by an immutable blob. */
export function validMaintenanceContextProbeTransition(previous: V4Session, next: V4Session): boolean {
  const payload = (s: V4Session, index: number): string | null => {
    if (!s.attempts[index]?.preparedInput) return null;
    if (!Object.hasOwn(s, "__v4CompactStorage")) return sha(s.attempts[index].preparedInput);
    const wire = s as unknown as { __v4CompactStorage: { slots: Array<{ kind: string; index: number; blob: { sha256: string } }> } };
    const slot = wire.__v4CompactStorage.slots.filter(row => row.kind === "attempt_prepared_input" && row.index === index);
    return slot.length === 1 && SHA.test(slot[0].blob.sha256) ? slot[0].blob.sha256 : null;
  };
  return (previous.maintenanceStageRecoveries ?? []).every(grant => {
    if (grant.contextProbeAuthorization === undefined) return true;
    const before = previous.attempts[grant.previousAttemptCount];
    if (!before?.preparedInput) return true;
    const after = next.attempts[grant.previousAttemptCount];
    return !!after && before.id === after.id && payload(previous, grant.previousAttemptCount) !== null
      && payload(previous, grant.previousAttemptCount) === payload(next, grant.previousAttemptCount);
  });
}
