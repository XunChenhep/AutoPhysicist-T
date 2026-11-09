import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { fingerprintForSession, stageContract, subjectForSession } from "./contract.js";
import { dataDerivationAssessmentAdoptionSnapshotSha256 } from "./dataDerivationAssessmentAdoption.js";
import { hasForwardRuntimePolicy, remainingStageRequests, stageCallLimit } from "./forwardRuntimePolicy.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING, DATA_DERIVATION_ASSESSMENT_POLICY } from "./dataDerivationAssessmentPolicy.js";
import { validateV4BlobRef } from "./blobStore.js";
import type { V4Attempt, V4Session, V4UnacceptedStageRecovery } from "./types.js";

export const UNACCEPTED_STAGE_RECOVERY_POLICY_ID = WORKFLOW_DEFINITION.unacceptedStageRecoveryPolicy.version;
const SCHEMA = "v4-unaccepted-stage-recovery-v1";
const SHA = /^[a-f0-9]{64}$/;
const stages: readonly string[] = WORKFLOW_DEFINITION.navigatorStages.map(stage => stage.id);
const keys = "admittedAt,failureArtifactId,failureArtifactSha256,failurePayloadSha256,fromStageId,policyId,previousAttemptCount,previousRevision,previousSessionSha256,schemaVersion,scientificRepairsUsed,sessionId,sourceArtifactCount,sourceArtifactsSha256,sourceAttemptId,sourceForwardIssueCount,sourceInputFingerprint,sourcePreparedInputSha256,sourceResponseSha256,stageId";
const rawHash = (text: string) => createHash("sha256").update(text).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
const artifactHash = (value: unknown) => rawHash(canonical(value));
const compact = (session: V4Session) => Object.hasOwn(session, "__v4CompactStorage");
export const unacceptedStageRecoverySnapshotSha256 = dataDerivationAssessmentAdoptionSnapshotSha256;

function payloadHash(session: V4Session, kind: "artifact_content" | "attempt_prepared_input", index: number): string | null {
  const value = kind === "artifact_content" ? session.artifacts[index]?.content : session.attempts[index]?.preparedInput;
  if (!value) return null;
  if (!compact(session)) return rawHash(JSON.stringify(value));
  const descriptor = (session as unknown as { __v4CompactStorage?: { slots?: Array<{ kind: string; index: number; blob: unknown }> } }).__v4CompactStorage;
  const slots = descriptor?.slots?.filter(slot => slot.kind === kind && slot.index === index);
  return slots?.length === 1 && validateV4BlobRef(slots[0].blob) ? slots[0].blob.sha256 : null;
}
const preparedInputHash = (session: V4Session, index: number) => payloadHash(session, "attempt_prepared_input", index);
const sourceArtifactsHash = (session: V4Session, count: number) => rawHash(JSON.stringify(session.artifacts.slice(0, count).map((artifact, index) => ({
  id: artifact.id, stageId: artifact.stageId, kind: artifact.kind, author: artifact.author, sha256: artifact.sha256,
  payloadSha256: payloadHash(session, "artifact_content", index),
}))));

/** New prepared native requests may use the existing scientific pool before
 * leaving an unaccepted stage. Old prepared requests have no such marker. */
export function canUseRemainingScientificCorrection(session: V4Session, attempt: V4Attempt, at: number): boolean {
  const prepared = attempt.preparedInput, stage = session.stages[attempt.stageId];
  return session.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID && hasForwardRuntimePolicy(session)
    && session.stageId === attempt.stageId && !!stage && stage.status === "active" && stage.acceptedArtifactIds.length === 0
    && session.attempts.at(-1)?.id === attempt.id && attempt.status === "rejected" && !!attempt.response
    && attempt.responseSha256 === rawHash(attempt.response) && !!prepared && prepared.promptSha256 === rawHash(prepared.prompt)
    && prepared.inputBytes === Buffer.byteLength(prepared.prompt)
    && prepared.responseTemplate.templateKind === "data_derivation_assessment_slots_v1"
    && isDeepStrictEqual(prepared.responseTemplate.formatExhaustionRecovery, {
      policyId: UNACCEPTED_STAGE_RECOVERY_POLICY_ID, rule: WORKFLOW_DEFINITION.unacceptedStageRecoveryPolicy.preAcceptanceRule })
    && isDeepStrictEqual(prepared.responseTemplate.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING)
    && (DATA_DERIVATION_ASSESSMENT_POLICY.stageIds as readonly string[]).includes(attempt.stageId)
    && stage.calls.format_repair >= stageCallLimit(session, "format_repair", attempt.stageId)
    && stage.calls.scientific_repair < stageCallLimit(session, "scientific_repair", attempt.stageId)
    && remainingStageRequests(session, attempt.stageId, "scientific_repair") > 0
    && Number.isSafeInteger(at) && at >= session.lastObservedAt && at < session.deadlineAt
    && stage.startedAt !== null && at < stage.startedAt + session.limits.stageMs;
}

export const REMAINING_SCIENTIFIC_CORRECTION_NOTICE = "FORMAT CORRECTION ALLOWANCE EXHAUSTED: use the remaining existing scientific_repair allowance for one complete scientific answer, not a format patch. The rejected responses remain unaccepted diagnostics. Preserve frozen upstream work, honestly address adverse facts and correct scientific inconsistencies; no call or deadline is refunded or renewed.";

/** Explain an already exhausted next-call budget; never select a call or grant a repair. */
export function nativeScientificCorrectionExhaustionReason(session: V4Session): string | null {
  const attempt = session.attempts.at(-1), stage = session.stages[session.stageId];
  const prepared = attempt?.preparedInput;
  if (session.nextCallKind !== "format_repair" || session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !hasForwardRuntimePolicy(session)
    || !stage || stage.status !== "active" || stage.acceptedArtifactIds.length || attempt?.stageId !== session.stageId
    || attempt.kind !== "scientific_repair" || attempt.status !== "rejected" || !attempt.error
    || prepared?.responseTemplate.templateKind !== "data_derivation_assessment_slots_v1"
    || !isDeepStrictEqual(prepared.responseTemplate.formatExhaustionRecovery, {
      policyId: UNACCEPTED_STAGE_RECOVERY_POLICY_ID, rule: WORKFLOW_DEFINITION.unacceptedStageRecoveryPolicy.preAcceptanceRule })
    || !isDeepStrictEqual(prepared.responseTemplate.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING)
    || !(DATA_DERIVATION_ASSESSMENT_POLICY.stageIds as readonly string[]).includes(session.stageId)) return null;
  const formatLimit = stageCallLimit(session, "format_repair"), scientificLimit = stageCallLimit(session, "scientific_repair");
  if (stage.calls.format_repair < formatLimit || stage.calls.scientific_repair < scientificLimit) return null;
  return `Format and scientific correction allowances exhausted (format_repair ${stage.calls.format_repair}/${formatLimit}; scientific_repair ${stage.calls.scientific_repair}/${scientificLimit}). Latest rejected response: ${attempt.error}`;
}

/** Reconstruct only the exact scientific input preceding the final technical
 * downgrade. The current downgrade is never disguised as an old authority. */
function originalInput(session: V4Session, receipt: V4UnacceptedStageRecovery, recoveryIndex: number): V4Session | null {
  const source = session.attempts[receipt.previousAttemptCount - 1];
  if (!source || source.id !== receipt.sourceAttemptId || source.inputFingerprint !== receipt.sourceInputFingerprint) return null;
  const original = { ...session, stageId: receipt.stageId, artifacts: session.artifacts.slice(0, receipt.sourceArtifactCount),
    attempts: session.attempts.slice(0, receipt.previousAttemptCount) };
  const preceding = (session.unacceptedStageRecoveries ?? []).slice(0, recoveryIndex);
  if (preceding.length) original.unacceptedStageRecoveries = preceding; else delete original.unacceptedStageRecoveries;
  const earlierMaintenance = (session.maintenanceStageRecoveries ?? []).filter(item => item.previousAttemptCount < receipt.previousAttemptCount);
  if (earlierMaintenance.length) original.maintenanceStageRecoveries = earlierMaintenance; else delete original.maintenanceStageRecoveries;
  if (session.dataDerivationAssessmentAdoption?.previousAttemptIds.includes(source.id)) delete original.dataDerivationAssessmentAdoption;
  if (receipt.sourceForwardIssueCount) original.forwardCompletion = { outcome: "technical_stop", issues: session.forwardCompletion!.issues.slice(0, receipt.sourceForwardIssueCount) };
  else delete original.forwardCompletion;
  try {
    return fingerprintForSession(original) === source.inputFingerprint && isDeepStrictEqual(subjectForSession(original), source.subject) ? original : null;
  } catch { return null; }
}

export function unacceptedStageRecoveryRepairIssues(session: V4Session, sourceAttemptId: string): string[] {
  const source = session.attempts.find(attempt => attempt.id === sourceAttemptId)!;
  return [...(source.rejectionIssues?.length ? source.rejectionIssues : [source.error ?? "The prior complete response was rejected."]),
    "EXPLICIT UNACCEPTED-STAGE SCIENTIFIC CORRECTION: author one complete native scientific answer, not a format patch. The original rejected answers and technical downgrade remain unaccepted diagnostics. Correct the scientific inconsistencies using the frozen upstream evidence, preserve and address adverse facts honestly, and do not manufacture support. This request consumes the existing scientific_repair allowance; no earlier call, deadline or accepted work was reset."];
}

function candidate(session: V4Session, at: number): V4UnacceptedStageRecovery | null {
  const issue = session.forwardCompletion?.issues.at(-1), source = session.attempts.at(-1), failure = session.artifacts.at(-1);
  if (!issue || !source || !failure) return null;
  return { schemaVersion: SCHEMA, policyId: UNACCEPTED_STAGE_RECOVERY_POLICY_ID, sessionId: session.id,
    previousRevision: session.revision, previousSessionSha256: unacceptedStageRecoverySnapshotSha256(session), admittedAt: at,
    fromStageId: session.stageId, stageId: issue.stageId, sourceAttemptId: source.id, sourceResponseSha256: source.responseSha256 ?? "",
    sourcePreparedInputSha256: preparedInputHash(session, session.attempts.length - 1) ?? "", sourceInputFingerprint: source.inputFingerprint,
    failureArtifactId: failure.id, failureArtifactSha256: failure.sha256, sourceArtifactCount: session.artifacts.length - 1,
    sourceArtifactsSha256: sourceArtifactsHash(session, session.artifacts.length - 1), failurePayloadSha256: payloadHash(session, "artifact_content", session.artifacts.length - 1) ?? "",
    sourceForwardIssueCount: session.forwardCompletion!.issues.length - 1, previousAttemptCount: session.attempts.length,
    scientificRepairsUsed: session.stages[issue.stageId]?.calls.scientific_repair ?? -1 };
}

/** Pure bounded checkpoint guard. There is no automatic recovery or allowance grant. */
export function unacceptedStageRecoveryBlocker(session: V4Session, at: number): string | null {
  if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider || !hasForwardRuntimePolicy(session))
    return "Unaccepted-stage recovery requires the manual forward research profile.";
  if (session.status !== "paused" || !session.forwardOperatorPaused || session.terminal || session.activeAttemptId !== null
    || session.activeCommandKey !== null || session.pendingWorkspaceTool || session.commands.some(command => command.status === "running")
    || session.attempts.some(attempt => ["dispatching", "waiting_manual", "response_recorded", "revision_requested"].includes(attempt.status)
      || attempt.status === "tool_requested" && !attempt.workspaceToolCompletion))
    return "Unaccepted-stage recovery requires an explicit operator pause with no active or pending request, tool or command.";
  const issue = session.forwardCompletion?.issues.at(-1), source = session.attempts.at(-1), failure = session.artifacts.at(-1);
  const origin = issue && session.stages[issue.stageId], from = stages.indexOf(session.stageId), index = issue ? stages.indexOf(issue.stageId) : -1;
  if (!issue || session.forwardCompletion?.outcome !== "technical_stop" || session.forwardCompletion.issues.some(item => item.kind !== "technical_stop" || item.decisionAttemptId !== null)
    || index < 0 || index + 1 !== from || !origin || origin.status !== "failed" || origin.acceptedArtifactIds.length
    || !source || source.stageId !== issue.stageId || source.status !== "rejected" || !source.response || !source.preparedInput
    || !SHA.test(source.responseSha256 ?? "") || !preparedInputHash(session, session.attempts.length - 1) || !source.error)
    return "Recovery is limited to the latest adjacent technical failure with no accepted result or scientific closure.";
  if (session.unacceptedStageRecoveries?.some(receipt => receipt.sourceAttemptId === source.id)
    || session.artifacts.some(artifact => artifact.stageId === issue.stageId && stageContract(issue.stageId).requiredArtifactKinds.includes(artifact.kind)))
    return "This unaccepted answer was already recovered or its scientific output already exists.";
  if (stages.slice(from).some(id => session.stages[id].status !== "not_started" || session.stages[id].requests !== 0
    || session.stages[id].startedAt !== null || session.stages[id].acceptedArtifactIds.length || Object.values(session.stages[id].calls).some(count => count !== 0))
    || session.attempts.some(attempt => stages.indexOf(attempt.stageId) >= from)
    || session.artifacts.some(artifact => stages.indexOf(artifact.stageId) >= from))
    return "No downstream stage may have started, requested work or recorded even a local artifact before recovery.";
  if (!Number.isSafeInteger(at) || at < session.lastObservedAt || at >= session.deadlineAt || origin.startedAt === null
    || at >= origin.startedAt + session.limits.stageMs)
    return "Recovery cannot renew an invalid or exhausted task/stage deadline.";
  if (origin.calls.scientific_repair >= stageCallLimit(session, "scientific_repair", issue.stageId)
    || remainingStageRequests(session, issue.stageId, "scientific_repair") <= 0)
    return "Recovery requires an existing unconsumed scientific_repair slot and shared stage/task capacity.";
  if (!failure || failure.kind !== "workflow_downgrade" || failure.stageId !== issue.stageId || failure.author !== "local_mechanical"
    || failure.id !== `${issue.stageId}:workflow_downgrade:${session.forwardCompletion.issues.length}` || !SHA.test(failure.sha256))
    return "The latest technical downgrade must be the exact final appended artifact.";
  if (!compact(session) && (source.responseSha256 !== rawHash(source.response) || source.preparedInput.promptSha256 !== rawHash(source.preparedInput.prompt)
    || source.preparedInput.inputBytes !== Buffer.byteLength(source.preparedInput.prompt)
    || session.artifacts.some(artifact => artifact.sha256 !== artifactHash(artifact.content))
    || failure.content.schemaVersion !== "v4-forward-downgrade-record-v1" || failure.content.kind !== "technical_stop"
    || failure.content.stageId !== issue.stageId || failure.content.reason !== issue.reason || failure.content.decisionAttemptId !== null
    || failure.content.scientificAcceptance !== false))
    return "Recovery lost the exact saved response, prompt, scientific authorities or technical failure hash.";
  // Prepared metadata lives in blobs on the storage wire. The journal binds
  // every blob slot in the checkpoint digest; full prompt validation occurs
  // before the controller can admit a hydrated checkpoint.
  if (compact(session)) return null;
  const receipt = candidate(session, at);
  if (!receipt || !originalInput(session, receipt, session.unacceptedStageRecoveries?.length ?? 0))
    return "The failed request does not match the exact preserved authority prefix and original policy fingerprint.";
  return null;
}

export function buildUnacceptedStageRecovery(session: V4Session, at: number): V4Session {
  const blocker = unacceptedStageRecoveryBlocker(session, at); if (blocker) throw new TypeError(blocker);
  const receipt = candidate(session, at)!;
  const next = structuredClone(session); next.revision++;
  next.unacceptedStageRecoveries = [...(next.unacceptedStageRecoveries ?? []), receipt];
  next.stageId = receipt.stageId; next.stages[receipt.stageId].status = "active";
  next.nextCallKind = "scientific_repair"; next.repairIssues = unacceptedStageRecoveryRepairIssues(session, receipt.sourceAttemptId);
  return next;
}

export function validUnacceptedStageRecoveries(session: V4Session): boolean {
  if (session.unacceptedStageRecoveries === undefined) return true;
  const receipts = session.unacceptedStageRecoveries;
  if (!Array.isArray(receipts) || !receipts.length || receipts.length > session.attempts.length || session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID) return false;
  return receipts.every((receipt, receiptIndex) => {
    if (!receipt || Object.keys(receipt).sort().join() !== keys || receipt.schemaVersion !== SCHEMA || receipt.policyId !== UNACCEPTED_STAGE_RECOVERY_POLICY_ID
      || receipt.sessionId !== session.id || !Number.isSafeInteger(receipt.previousRevision) || receipt.previousRevision < 0 || receipt.previousRevision >= session.revision
      || !Number.isSafeInteger(receipt.admittedAt) || receipt.admittedAt < session.createdAt
      || ![receipt.previousSessionSha256, receipt.sourceInputFingerprint, receipt.sourcePreparedInputSha256, receipt.sourceResponseSha256,
        receipt.failureArtifactSha256, receipt.failurePayloadSha256, receipt.sourceArtifactsSha256].every(value => typeof value === "string" && SHA.test(value))
      || !Number.isSafeInteger(receipt.previousAttemptCount) || receipt.previousAttemptCount < 1 || receipt.previousAttemptCount > session.attempts.length
      || !Number.isSafeInteger(receipt.sourceArtifactCount) || receipt.sourceArtifactCount < 1 || receipt.sourceArtifactCount >= session.artifacts.length
      || !Number.isSafeInteger(receipt.sourceForwardIssueCount) || receipt.sourceForwardIssueCount < 0
      || !Number.isSafeInteger(receipt.scientificRepairsUsed) || receipt.scientificRepairsUsed < 0
      || stages.indexOf(receipt.stageId) < 0 || stages.indexOf(receipt.stageId) + 1 !== stages.indexOf(receipt.fromStageId)
      || receipts.slice(0, receiptIndex).some(prior => prior.sourceAttemptId === receipt.sourceAttemptId || prior.previousRevision >= receipt.previousRevision)) return false;
    const source = session.attempts[receipt.previousAttemptCount - 1], failure = session.artifacts[receipt.sourceArtifactCount];
    const issue = session.forwardCompletion?.issues[receipt.sourceForwardIssueCount];
    if (!source || source.id !== receipt.sourceAttemptId || source.status !== "rejected" || source.stageId !== receipt.stageId
      || source.responseSha256 !== receipt.sourceResponseSha256 || source.inputFingerprint !== receipt.sourceInputFingerprint
      || preparedInputHash(session, receipt.previousAttemptCount - 1) !== receipt.sourcePreparedInputSha256
      || sourceArtifactsHash(session, receipt.sourceArtifactCount) !== receipt.sourceArtifactsSha256
      || payloadHash(session, "artifact_content", receipt.sourceArtifactCount) !== receipt.failurePayloadSha256
      || !failure || failure.id !== receipt.failureArtifactId || failure.sha256 !== receipt.failureArtifactSha256 || failure.kind !== "workflow_downgrade"
      || failure.stageId !== receipt.stageId || failure.author !== "local_mechanical"
      || !issue || issue.stageId !== receipt.stageId || issue.kind !== "technical_stop" || issue.decisionAttemptId !== null) return false;
    if (!compact(session) && (source.responseSha256 !== rawHash(source.response ?? "")
      || source.preparedInput?.promptSha256 !== rawHash(source.preparedInput?.prompt ?? "")
      || source.preparedInput.inputBytes !== Buffer.byteLength(source.preparedInput.prompt)
      || failure.sha256 !== artifactHash(failure.content) || failure.content.kind !== "technical_stop"
      || failure.content.stageId !== issue.stageId || failure.content.reason !== issue.reason || failure.content.decisionAttemptId !== null
      || failure.content.scientificAcceptance !== false || !originalInput(session, receipt, receiptIndex))) return false;
    return true;
  });
}

/** Only the bounded operational patch is legal. All old payloads and counts
 * remain identical on both hydrated and compact journal representations. */
export function validUnacceptedStageRecoveryTransition(previous: V4Session, next: V4Session): boolean {
  if (!validUnacceptedStageRecoveries(next)) return false;
  const before = previous.unacceptedStageRecoveries ?? [], after = next.unacceptedStageRecoveries ?? [];
  if (after.length === before.length) return isDeepStrictEqual(before, after);
  if (after.length !== before.length + 1 || !isDeepStrictEqual(after.slice(0, -1), before)) return false;
  const receipt = after.at(-1)!;
  if (unacceptedStageRecoveryBlocker(previous, receipt.admittedAt) || receipt.previousRevision !== previous.revision || next.revision !== previous.revision + 1
    || receipt.fromStageId !== previous.stageId || receipt.previousAttemptCount !== previous.attempts.length
    || receipt.sourceAttemptId !== previous.attempts.at(-1)?.id || receipt.sourceArtifactCount !== previous.artifacts.length - 1
    || receipt.sourceForwardIssueCount !== previous.forwardCompletion!.issues.length - 1
    || receipt.scientificRepairsUsed !== previous.stages[receipt.stageId]?.calls.scientific_repair
    || receipt.previousSessionSha256 !== unacceptedStageRecoverySnapshotSha256(previous)
    || next.stageId !== receipt.stageId || next.stages[receipt.stageId].status !== "active" || next.nextCallKind !== "scientific_repair"
    || !isDeepStrictEqual(next.repairIssues, unacceptedStageRecoveryRepairIssues(previous, receipt.sourceAttemptId))) return false;
  const restored = structuredClone(next); restored.revision = previous.revision;
  if (previous.unacceptedStageRecoveries) restored.unacceptedStageRecoveries = structuredClone(previous.unacceptedStageRecoveries); else delete restored.unacceptedStageRecoveries;
  restored.stageId = previous.stageId; restored.stages[receipt.stageId].status = previous.stages[receipt.stageId].status;
  restored.nextCallKind = previous.nextCallKind; restored.repairIssues = [...previous.repairIssues];
  return isDeepStrictEqual(restored, previous);
}
