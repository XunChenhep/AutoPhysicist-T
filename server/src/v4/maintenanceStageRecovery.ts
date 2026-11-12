import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { effectiveManualProvider, fingerprintForSession, stageContract, subjectForSession } from "./contract.js";
import { dataDerivationAssessmentAdoptionSnapshotSha256, effectiveDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentAdoption.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING, DATA_DERIVATION_ASSESSMENT_POLICY } from "./dataDerivationAssessmentPolicy.js";
import { hasForwardRuntimePolicy, remainingStageRequests, remainingTaskRequests, stageCallLimit, stageRequestLimit } from "./forwardRuntimePolicy.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import { validateV4BlobRef } from "./blobStore.js";
import type { V4Attempt, V4MaintenanceStageRecovery, V4Session, V4StageState } from "./types.js";

const policy = WORKFLOW_DEFINITION.maintenanceStageRecoveryPolicy;
const referencePolicy = WORKFLOW_DEFINITION.referenceRepairMaintenancePolicy;
const sourceUsePolicy = WORKFLOW_DEFINITION.sourceUseConditionalMaintenancePolicy;
const scientificRoutingPolicy = WORKFLOW_DEFINITION.scientificRoutingMaintenancePolicy;
export const MAINTENANCE_STAGE_RECOVERY_POLICY_ID = policy.version;
export const REFERENCE_REPAIR_MAINTENANCE_POLICY_ID = referencePolicy.version;
export const SOURCE_USE_CONDITIONAL_MAINTENANCE_POLICY_ID = sourceUsePolicy.version;
export const SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID = scientificRoutingPolicy.version;
export const MAINTENANCE_CONTEXT_PROBE_BINDING = Object.freeze({ version: scientificRoutingPolicy.contextProbePolicy.version,
  sha256: createHash("sha256").update(JSON.stringify(scientificRoutingPolicy.contextProbePolicy)).digest("hex") });
export const MAINTENANCE_STAGE_RECOVERY_STOP_STAGE = policy.stopAfterStageId;
export const maintenanceStageRecoverySnapshotSha256 = dataDerivationAssessmentAdoptionSnapshotSha256;
const schema = "v4-maintenance-stage-recovery-v1";
const stages: readonly string[] = WORKFLOW_DEFINITION.navigatorStages.map(stage => stage.id);
const policies = [policy, referencePolicy, sourceUsePolicy, scientificRoutingPolicy] as const;
const policyFor = (policyId: string) => policies.find(item => item.version === policyId);
const validGrantOrder = (receipts: readonly V4MaintenanceStageRecovery[], stageId: string, policyId: string): boolean => {
  const selected = policyFor(policyId);
  return !!selected && !receipts.some(item => item.stageId === stageId && item.policyId === policyId)
    && (!("requiredPreviousPolicyId" in selected) || receipts.some(item => item.stageId === stageId && item.policyId === selected.requiredPreviousPolicyId));
};
const SHA = /^[a-f0-9]{64}$/;
const rawHash = (text: string) => createHash("sha256").update(text).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}` : JSON.stringify(value) ?? "null";
const artifactHash = (value: unknown) => rawHash(canonical(value));
const compact = (session: V4Session) => Object.hasOwn(session, "__v4CompactStorage");
const keys = "additionalCalls,admittedAt,callsAtAdmission,failureArtifactId,failureArtifactSha256,failurePayloadSha256,fromStageId,policyId,previousAttemptCount,previousRevision,previousSessionSha256,previousStopBoundary,reopenedStages,schemaVersion,sessionId,sourceArtifactCount,sourceArtifactsSha256,sourceAttemptId,sourceForwardIssueCount,sourceInputFingerprint,sourceModelId,sourcePreparedInputSha256,sourceResponsePayloadSha256,sourceResponseSha256,stageId,stopAfterStageId";
const sharedKeys = [...keys.split(","), "sharedStageRequestAllowance"].sort().join();
const probeKeys = [...sharedKeys.split(","), "contextProbeAuthorization"].sort().join();
function payloadHash(session: V4Session, kind: "artifact_content" | "attempt_prepared_input" | "attempt_response", index: number): string | null {
  const value = kind === "artifact_content" ? session.artifacts[index]?.content
    : kind === "attempt_response" ? session.attempts[index]?.response : session.attempts[index]?.preparedInput;
  if (value === undefined || value === null) return null;
  if (!compact(session)) return rawHash(JSON.stringify(value));
  const descriptor = (session as unknown as { __v4CompactStorage?: { slots?: Array<{ kind: string; index: number; blob: unknown }> } }).__v4CompactStorage;
  const slots = descriptor?.slots?.filter(slot => slot.kind === kind && slot.index === index);
  return slots?.length === 1 && validateV4BlobRef(slots[0].blob) ? slots[0].blob.sha256 : null;
}
const sourcesHash = (session: V4Session, count: number) => rawHash(JSON.stringify(session.artifacts.slice(0, count).map((item, index) => ({
  id: item.id, kind: item.kind, stageId: item.stageId, author: item.author, sha256: item.sha256,
  payloadSha256: payloadHash(session, "artifact_content", index),
}))));
const zeroWork = (state: V4StageState | undefined): boolean => !!state && state.requests === 0 && state.startedAt === null
  && Array.isArray(state.acceptedArtifactIds) && !state.acceptedArtifactIds.length && !!state.calls
  && Object.keys(state.calls).sort().join() === "artifact_access,author,continuation,format_repair,scientific_repair,transport_retry"
  && Object.values(state.calls).every(value => value === 0);
const nativeSource = (source: V4Attempt) => source.preparedInput?.protocolId === MANUAL_RESEARCH_PROTOCOL_ID
  && source.preparedInput.responseTemplate.templateKind === DATA_DERIVATION_ASSESSMENT_POLICY.responseFormat
  && isDeepStrictEqual(source.preparedInput.responseTemplate.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);

/** Internal exact reconstruction also works before a receipt has been appended.
 * A retained downgrade is not disguised as an authority in the older prompt. */
function originalInput(session: V4Session, receipt: V4MaintenanceStageRecovery, index: number): V4Session | null {
  const source = session.attempts[receipt.previousAttemptCount - 1];
  if (!source || source.id !== receipt.sourceAttemptId) return null;
  const original = { ...session, stageId: receipt.stageId, artifacts: session.artifacts.slice(0, receipt.sourceArtifactCount),
    attempts: session.attempts.slice(0, receipt.previousAttemptCount) };
  const preceding = (session.maintenanceStageRecoveries ?? []).slice(0, index);
  if (preceding.length) original.maintenanceStageRecoveries = preceding; else delete original.maintenanceStageRecoveries;
  const oldRecoveries = (session.unacceptedStageRecoveries ?? []).filter(item => item.previousAttemptCount < receipt.previousAttemptCount);
  if (oldRecoveries.length) original.unacceptedStageRecoveries = oldRecoveries; else delete original.unacceptedStageRecoveries;
  if (session.dataDerivationAssessmentAdoption?.previousAttemptIds.includes(source.id)) delete original.dataDerivationAssessmentAdoption;
  if (receipt.sourceForwardIssueCount) original.forwardCompletion = { outcome: "technical_stop", issues: session.forwardCompletion!.issues.slice(0, receipt.sourceForwardIssueCount) };
  else delete original.forwardCompletion;
  try { return fingerprintForSession(original) === receipt.sourceInputFingerprint && source.inputFingerprint === receipt.sourceInputFingerprint
    && isDeepStrictEqual(subjectForSession(original), source.subject) ? original : null; } catch { return null; }
}

function candidate(session: V4Session, at: number, policyId: string = MAINTENANCE_STAGE_RECOVERY_POLICY_ID): V4MaintenanceStageRecovery | null {
  const selectedPolicy = policyFor(policyId);
  const issue = session.forwardCompletion?.issues.at(-1), source = session.attempts.at(-1), failure = session.artifacts.at(-1);
  if (!selectedPolicy || !issue || !source || !failure) return null;
  return { schemaVersion: schema, policyId: selectedPolicy.version, sessionId: session.id, previousRevision: session.revision,
    previousSessionSha256: maintenanceStageRecoverySnapshotSha256(session), admittedAt: at, fromStageId: session.stageId,
    stageId: issue.stageId, stopAfterStageId: selectedPolicy.stopAfterStageId, sourceAttemptId: source.id, sourceModelId: source.modelId,
    sourceResponseSha256: source.responseSha256 ?? "", sourceResponsePayloadSha256: payloadHash(session, "attempt_response", session.attempts.length - 1) ?? "",
    sourcePreparedInputSha256: payloadHash(session, "attempt_prepared_input", session.attempts.length - 1) ?? "", sourceInputFingerprint: source.inputFingerprint,
    failureArtifactId: failure.id, failureArtifactSha256: failure.sha256, failurePayloadSha256: payloadHash(session, "artifact_content", session.artifacts.length - 1) ?? "",
    sourceArtifactCount: session.artifacts.length - 1, sourceArtifactsSha256: sourcesHash(session, session.artifacts.length - 1),
    sourceForwardIssueCount: session.forwardCompletion!.issues.length - 1, previousAttemptCount: session.attempts.length,
    additionalCalls: { ...selectedPolicy.additionalCalls }, callsAtAdmission: {
      scientific_repair: session.stages[issue.stageId]?.calls.scientific_repair ?? -1, format_repair: session.stages[issue.stageId]?.calls.format_repair ?? -1 },
    ...("contextProbePolicy" in selectedPolicy ? { contextProbeAuthorization: { ...MAINTENANCE_CONTEXT_PROBE_BINDING } } : {}),
    ...("additionalStageRequests" in selectedPolicy ? { sharedStageRequestAllowance: {
      additional: selectedPolicy.additionalStageRequests, requestsAtAdmission: session.stages[issue.stageId].requests,
      ceilingBefore: stageRequestLimit(session, issue.stageId, "scientific_repair") } } : {}),
    reopenedStages: stages.slice(stages.indexOf(issue.stageId) + 1, stages.indexOf(session.stageId))
      .map(stageId => ({ stageId, previous: structuredClone(session.stages[stageId]) })),
    previousStopBoundary: session.stageStopBoundary ? { ...session.stageStopBoundary } : null,
  };
}

export function maintenanceStageRecoveryBlocker(session: V4Session, at: number, policyId: string = MAINTENANCE_STAGE_RECOVERY_POLICY_ID): string | null {
  const selectedPolicy = policyFor(policyId);
  if (!selectedPolicy) return "Unknown explicit maintenance recovery policy.";
  if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider || !hasForwardRuntimePolicy(session))
    return "Maintenance recovery requires the manual forward research profile.";
  if (session.status !== "paused" || !session.forwardOperatorPaused || session.terminal || session.activeAttemptId !== null
    || session.activeCommandKey !== null || session.pendingWorkspaceTool || session.commands.some(command => command.status === "running")
    || session.attempts.some(attempt => ["dispatching", "waiting_manual", "response_recorded", "revision_requested"].includes(attempt.status)
      || attempt.status === "tool_requested" && !attempt.workspaceToolCompletion))
    return "Maintenance recovery requires an operator-paused checkpoint without active, prepared or pending work.";
  const issue = session.forwardCompletion?.issues.at(-1), source = session.attempts.at(-1), failure = session.artifacts.at(-1);
  const origin = issue && session.stages[issue.stageId], from = stages.indexOf(session.stageId), index = issue ? stages.indexOf(issue.stageId) : -1;
  if (!issue || !(selectedPolicy.allowedStageIds as readonly string[]).includes(issue.stageId) || session.forwardCompletion?.outcome !== "technical_stop"
    || session.forwardCompletion.issues.some(item => item.kind !== "technical_stop" || item.decisionAttemptId !== null)
    || index < 0 || from <= index || index > stages.indexOf(selectedPolicy.stopAfterStageId)
    || !origin || origin.status !== "failed" || origin.acceptedArtifactIds.length
    || !source || source.stageId !== issue.stageId || source.status !== "rejected" || !source.response || !source.error || !source.preparedInput
    || !isDeepStrictEqual(effectiveDataDerivationAssessmentPolicy(session, source), DATA_DERIVATION_ASSESSMENT_BINDING))
    return "Maintenance recovery is limited to the latest technically failed unaccepted native author stage, without scientific closure or review reopening.";
  if (!validGrantOrder(session.maintenanceStageRecoveries ?? [], issue.stageId, selectedPolicy.version)
    || session.artifacts.some(artifact => artifact.stageId === issue.stageId && stageContract(issue.stageId).requiredArtifactKinds.includes(artifact.kind)))
    return "This stage already received its one maintenance grant for this policy, lacks its required prior grant, or has recorded scientific output.";
  if (stages.slice(index + 1, from).some(id => session.stages[id]?.status !== "not_executed" || !zeroWork(session.stages[id]))
    || stages.slice(from).some(id => session.stages[id]?.status !== "not_started" || !zeroWork(session.stages[id]))
    || session.attempts.some(attempt => stages.indexOf(attempt.stageId) > index)
    || session.artifacts.some(artifact => stages.indexOf(artifact.stageId) > index))
    return "Only zero-work not_executed successors may be reopened; no downstream request, accepted result or local artifact may exist.";
  if (!Number.isSafeInteger(at) || at < session.lastObservedAt || at >= session.deadlineAt || origin.startedAt === null || at >= origin.startedAt + session.limits.stageMs)
    return "Maintenance recovery cannot renew task or stage deadlines.";
  const sharedExtension = "additionalStageRequests" in selectedPolicy ? selectedPolicy.additionalStageRequests : 0;
  const requiredRequests = selectedPolicy.additionalCalls.scientific_repair + selectedPolicy.additionalCalls.format_repair;
  if (session.limits.scientificRepairs === 0 || session.limits.formatRepairs === 0
    || origin.calls.scientific_repair !== stageCallLimit(session, "scientific_repair", issue.stageId)
    || origin.calls.format_repair !== stageCallLimit(session, "format_repair", issue.stageId)
    || remainingTaskRequests(session, issue.stageId, "scientific_repair") < requiredRequests
    || (sharedExtension ? origin.requests !== stageRequestLimit(session, issue.stageId, "scientific_repair")
      : remainingStageRequests(session, issue.stageId, "scientific_repair") < requiredRequests))
    return selectedPolicy.version === SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID
      ? "This explicit scientific routing maintenance requires exhausted prior correction pools and stage ceiling, plus one remaining task request; no format, reading, transport or deadline allowance is added."
      : sharedExtension
      ? "This explicit maintenance policy requires exhausted correction pools and the exact exhausted prior stage ceiling, plus two remaining task requests; disabled pools and deadlines stay unchanged."
      : "Maintenance recovery needs exhausted original correction pools and two remaining shared requests; disabled pools and shared caps are unchanged.";
  if (!failure || failure.kind !== "workflow_downgrade" || failure.stageId !== issue.stageId || failure.author !== "local_mechanical"
    || failure.id !== `${issue.stageId}:workflow_downgrade:${session.forwardCompletion.issues.length}`)
    return "The exact latest technical downgrade must remain the final appended artifact.";
  if (compact(session)) return null;
  const provider = effectiveManualProvider(session);
  if (!nativeSource(source) || !provider || source.modelId !== provider.modelId || source.preparedInput.protocolSha256 !== session.stageProtocolSha256
    || source.preparedInput.contextTokens !== provider.contextTokens || source.preparedInput.maxOutputTokens !== provider.maxOutputTokens
    || source.preparedInput.safetyTokens !== provider.safetyTokens || source.responseSha256 !== rawHash(source.response)
    || source.preparedInput.promptSha256 !== rawHash(source.preparedInput.prompt) || source.preparedInput.inputBytes !== Buffer.byteLength(source.preparedInput.prompt)
    || session.artifacts.some(artifact => artifact.sha256 !== artifactHash(artifact.content))
    || failure.content.schemaVersion !== "v4-forward-downgrade-record-v1" || failure.content.kind !== "technical_stop"
    || failure.content.stageId !== issue.stageId || failure.content.reason !== issue.reason || failure.content.decisionAttemptId !== null
    || failure.content.scientificAcceptance !== false) return "Maintenance recovery lost exact raw responses, native prompts, upstream hashes or technical downgrade provenance.";
  const receipt = candidate(session, at, selectedPolicy.version);
  return receipt && originalInput(session, receipt, session.maintenanceStageRecoveries?.length ?? 0) ? null
    : "Maintenance recovery cannot reconstruct the exact original scientific input fingerprint.";
}

export function maintenanceStageRecoveryRepairIssues(session: V4Session, sourceAttemptId: string, policyId: string = MAINTENANCE_STAGE_RECOVERY_POLICY_ID): string[] {
  const source = session.attempts.find(attempt => attempt.id === sourceAttemptId)!;
  return [...(source.rejectionIssues?.length ? source.rejectionIssues : [source.error ?? "The previous complete response was rejected."]),
    policyId === SCIENTIFIC_ROUTING_MAINTENANCE_POLICY_ID
      ? "EXPLICIT BOUNDED MAINTENANCE CORRECTION: one additional scientific correction and no additional format correction were authorized for this unaccepted stage. Use the correction form supplied by this exact request. Preserve and address the earlier complete arguments, adverse facts and exact rejected patches as unaccepted diagnostics. Frozen upstream evidence, all prior grants, failed attempts, downgrade records, counters and deadlines stay unchanged. Its exact first scientific request has one explicitly authorized byte-risk probe within the unchanged fixed model capacity and double-byte hard limit; provider rejection or uncertain dispatch pauses for the operator without automatic retry. No reading, transport or other call allowance is added; stop after Calculation-Need Check."
      : "EXPLICIT BOUNDED MAINTENANCE CORRECTION: one additional complete scientific answer and, only if needed, one additional format correction were authorized for this unaccepted stage. Return the full native answer, not a standalone patch. Preserve and address the earlier complete arguments, adverse facts and exact rejected patches as unaccepted diagnostics. Frozen upstream evidence, old failed attempts, downgrade records, counters and deadlines stay unchanged. This is not acceptance, another review or a capacity exception; stop after Calculation-Need Check."];
}

export function buildMaintenanceStageRecovery(session: V4Session, at: number, policyId: string = MAINTENANCE_STAGE_RECOVERY_POLICY_ID): V4Session {
  const blocker = maintenanceStageRecoveryBlocker(session, at, policyId); if (blocker) throw new TypeError(blocker);
  const receipt = candidate(session, at, policyId)!; const next = structuredClone(session); next.revision++;
  next.maintenanceStageRecoveries = [...(next.maintenanceStageRecoveries ?? []), receipt];
  next.stageId = receipt.stageId; next.stages[receipt.stageId].status = "active";
  for (const item of receipt.reopenedStages) next.stages[item.stageId] = { ...next.stages[item.stageId], status: "not_started", reason: null };
  next.stageStopBoundary = { afterStageId: receipt.stopAfterStageId, paused: false };
  next.nextCallKind = "scientific_repair"; next.repairIssues = maintenanceStageRecoveryRepairIssues(session, receipt.sourceAttemptId, receipt.policyId);
  return next;
}

export function validMaintenanceStageRecoveries(session: V4Session): boolean {
  if (session.maintenanceStageRecoveries === undefined) return true;
  const receipts = session.maintenanceStageRecoveries;
  if (!Array.isArray(receipts) || !receipts.length || receipts.length > policies.reduce((sum, item) => sum + item.allowedStageIds.length * item.maximumGrantsPerStage, 0)
    || session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID) return false;
  return receipts.every((receipt, index) => {
    const selectedPolicy = receipt && policyFor(receipt.policyId), preceding = receipts.slice(0, index);
    if (!receipt || !selectedPolicy || Object.keys(receipt).sort().join() !== ("contextProbePolicy" in selectedPolicy ? probeKeys : "additionalStageRequests" in selectedPolicy ? sharedKeys : keys) || receipt.schemaVersion !== schema || receipt.sessionId !== session.id
      || !(selectedPolicy.allowedStageIds as readonly string[]).includes(receipt.stageId) || receipt.stopAfterStageId !== selectedPolicy.stopAfterStageId
      || typeof receipt.sourceModelId !== "string" || !receipt.sourceModelId.trim()
      || !Number.isSafeInteger(receipt.previousRevision) || receipt.previousRevision < 0 || receipt.previousRevision >= session.revision
      || !Number.isSafeInteger(receipt.admittedAt) || receipt.admittedAt < session.createdAt
      || ![receipt.previousSessionSha256, receipt.sourceResponseSha256, receipt.sourceResponsePayloadSha256, receipt.sourcePreparedInputSha256,
        receipt.sourceInputFingerprint, receipt.sourceArtifactsSha256, receipt.failureArtifactSha256, receipt.failurePayloadSha256].every(value => typeof value === "string" && SHA.test(value))
      || !Number.isSafeInteger(receipt.previousAttemptCount) || receipt.previousAttemptCount < 1 || receipt.previousAttemptCount > session.attempts.length
      || !Number.isSafeInteger(receipt.sourceArtifactCount) || receipt.sourceArtifactCount < 1 || receipt.sourceArtifactCount >= session.artifacts.length
      || !Number.isSafeInteger(receipt.sourceForwardIssueCount) || receipt.sourceForwardIssueCount < 0
      || !isDeepStrictEqual(receipt.additionalCalls, selectedPolicy.additionalCalls) || !receipt.callsAtAdmission
      || Object.keys(receipt.callsAtAdmission).sort().join() !== "format_repair,scientific_repair"
      || Object.values(receipt.callsAtAdmission).some(value => !Number.isSafeInteger(value) || value < 1)
      || stages.indexOf(receipt.fromStageId) <= stages.indexOf(receipt.stageId)
      || !validGrantOrder(preceding, receipt.stageId, receipt.policyId)
      || preceding.some(prior => prior.previousRevision >= receipt.previousRevision || prior.previousAttemptCount >= receipt.previousAttemptCount)) return false;
    if ("contextProbePolicy" in selectedPolicy && !isDeepStrictEqual(receipt.contextProbeAuthorization, MAINTENANCE_CONTEXT_PROBE_BINDING)) return false;
    // Admission must exhaust the original ceilings plus only the earlier grants.
    // The budget module intentionally has no dependency on this integrity validator.
    const priorBudget = { ...session, maintenanceStageRecoveries: preceding.length ? preceding : undefined };
    try {
      if (receipt.callsAtAdmission.scientific_repair !== stageCallLimit(priorBudget, "scientific_repair", receipt.stageId)
        || receipt.callsAtAdmission.format_repair !== stageCallLimit(priorBudget, "format_repair", receipt.stageId)) return false;
      if ("additionalStageRequests" in selectedPolicy) {
        const shared = receipt.sharedStageRequestAllowance, ceiling = stageRequestLimit(priorBudget, receipt.stageId, "scientific_repair");
        if (!shared || Object.keys(shared).sort().join() !== "additional,ceilingBefore,requestsAtAdmission"
          || shared.additional !== selectedPolicy.additionalStageRequests || shared.ceilingBefore !== ceiling || shared.requestsAtAdmission !== ceiling
          || shared.requestsAtAdmission < 1 + receipt.callsAtAdmission.scientific_repair + receipt.callsAtAdmission.format_repair
          || session.stages[receipt.stageId].requests < shared.requestsAtAdmission) return false;
      }
    } catch { return false; }
    const requiredStages = stages.slice(stages.indexOf(receipt.stageId) + 1, stages.indexOf(receipt.fromStageId));
    if (!Array.isArray(receipt.reopenedStages) || !isDeepStrictEqual(receipt.reopenedStages.map(item => item.stageId), requiredStages)
      || receipt.reopenedStages.some(item => Object.keys(item).sort().join() !== "previous,stageId" || item.previous?.status !== "not_executed" || !zeroWork(item.previous))
      || receipt.previousStopBoundary !== null && (!receipt.previousStopBoundary || Object.keys(receipt.previousStopBoundary).sort().join() !== "afterStageId,paused"
        || !stages.includes(receipt.previousStopBoundary.afterStageId) || typeof receipt.previousStopBoundary.paused !== "boolean")) return false;
    const source = session.attempts[receipt.previousAttemptCount - 1], failure = session.artifacts[receipt.sourceArtifactCount];
    const issue = session.forwardCompletion?.issues[receipt.sourceForwardIssueCount];
    if (!source || source.id !== receipt.sourceAttemptId || source.modelId !== receipt.sourceModelId || source.status !== "rejected" || source.stageId !== receipt.stageId
      || source.responseSha256 !== receipt.sourceResponseSha256 || source.inputFingerprint !== receipt.sourceInputFingerprint
      || payloadHash(session, "attempt_response", receipt.previousAttemptCount - 1) !== receipt.sourceResponsePayloadSha256
      || payloadHash(session, "attempt_prepared_input", receipt.previousAttemptCount - 1) !== receipt.sourcePreparedInputSha256
      || sourcesHash(session, receipt.sourceArtifactCount) !== receipt.sourceArtifactsSha256
      || payloadHash(session, "artifact_content", receipt.sourceArtifactCount) !== receipt.failurePayloadSha256
      || !failure || failure.id !== receipt.failureArtifactId || failure.sha256 !== receipt.failureArtifactSha256 || failure.kind !== "workflow_downgrade"
      || failure.stageId !== receipt.stageId || failure.author !== "local_mechanical"
      || !issue || issue.stageId !== receipt.stageId || issue.kind !== "technical_stop" || issue.decisionAttemptId !== null
      || session.stages[receipt.stageId].calls.scientific_repair < receipt.callsAtAdmission.scientific_repair
      || session.stages[receipt.stageId].calls.format_repair < receipt.callsAtAdmission.format_repair) return false;
    if (!compact(session) && (!nativeSource(source) || source.responseSha256 !== rawHash(source.response ?? "")
      || source.preparedInput!.promptSha256 !== rawHash(source.preparedInput!.prompt) || source.preparedInput!.inputBytes !== Buffer.byteLength(source.preparedInput!.prompt)
      || failure.sha256 !== artifactHash(failure.content) || failure.content.kind !== "technical_stop" || failure.content.stageId !== issue.stageId
      || failure.content.reason !== issue.reason || failure.content.decisionAttemptId !== null || failure.content.scientificAcceptance !== false
      || !originalInput(session, receipt, index))) return false;
    return true;
  });
}

export function validMaintenanceStageRecoveryTransition(previous: V4Session, next: V4Session): boolean {
  if (!validMaintenanceStageRecoveries(next)) return false;
  const before = previous.maintenanceStageRecoveries ?? [], after = next.maintenanceStageRecoveries ?? [];
  if (after.length === before.length) return isDeepStrictEqual(before, after);
  if (after.length !== before.length + 1 || !isDeepStrictEqual(after.slice(0, -1), before)) return false;
  const receipt = after.at(-1)!;
  if (maintenanceStageRecoveryBlocker(previous, receipt.admittedAt, receipt.policyId) || !isDeepStrictEqual(receipt, candidate(previous, receipt.admittedAt, receipt.policyId))
    || next.revision !== previous.revision + 1 || next.stageId !== receipt.stageId || next.stages[receipt.stageId].status !== "active"
    || next.nextCallKind !== "scientific_repair" || !isDeepStrictEqual(next.repairIssues, maintenanceStageRecoveryRepairIssues(previous, receipt.sourceAttemptId, receipt.policyId))
    || !isDeepStrictEqual(next.stageStopBoundary, { afterStageId: receipt.stopAfterStageId, paused: false })) return false;
  const restored = structuredClone(next); restored.revision = previous.revision;
  if (previous.maintenanceStageRecoveries) restored.maintenanceStageRecoveries = structuredClone(previous.maintenanceStageRecoveries); else delete restored.maintenanceStageRecoveries;
  restored.stageId = previous.stageId; restored.stages[receipt.stageId].status = previous.stages[receipt.stageId].status;
  for (const item of receipt.reopenedStages) {
    if (!isDeepStrictEqual(next.stages[item.stageId], { ...item.previous, status: "not_started", reason: null })) return false;
    restored.stages[item.stageId] = structuredClone(item.previous);
  }
  if (previous.stageStopBoundary) restored.stageStopBoundary = { ...previous.stageStopBoundary }; else delete restored.stageStopBoundary;
  restored.nextCallKind = previous.nextCallKind; restored.repairIssues = [...previous.repairIssues];
  return isDeepStrictEqual(restored, previous);
}

/** Public diagnostic-only reconstruction requires an already valid immutable receipt. */
export function maintenanceStageRecoveryOriginalInput(session: V4Session, receipt: V4MaintenanceStageRecovery): V4Session | null {
  if (compact(session) || !validMaintenanceStageRecoveries(session)) return null;
  const index = session.maintenanceStageRecoveries!.findIndex(item => isDeepStrictEqual(item, receipt));
  return index >= 0 ? originalInput(session, receipt, index) : null;
}

/** Exactly the first new scientific attempt after this explicit grant may link
 * its previous rejected raw response. No cross-authority capacity credit. */
export function maintenanceStageRecoverySourceMatches(session: V4Session, attempt: V4Attempt, source: V4Attempt): boolean {
  const receipt = session.maintenanceStageRecoveries?.find(item => item.sourceAttemptId === source.id);
  if (!receipt || compact(session) || !validMaintenanceStageRecoveries(session) || attempt.kind !== "scientific_repair"
    || attempt.stageId !== receipt.stageId || source.stageId !== receipt.stageId || session.stageId !== receipt.stageId
    || source.status !== "rejected" || source.id === attempt.id || attempt.inputFingerprint !== fingerprintForSession(session)
    || source.responseSha256 !== receipt.sourceResponseSha256 || source.inputFingerprint !== receipt.sourceInputFingerprint
    || attempt.modelId !== source.modelId || !isDeepStrictEqual(attempt.subject, source.subject)) return false;
  const position = session.attempts.findIndex(item => item.id === attempt.id), preceding = position < 0 ? session.attempts : session.attempts.slice(0, position);
  return preceding.length === receipt.previousAttemptCount && preceding.at(-1)?.id === source.id
    && session.artifacts.length === receipt.sourceArtifactCount + 1 && !!maintenanceStageRecoveryOriginalInput(session, receipt);
}
