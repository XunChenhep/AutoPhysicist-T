import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import { providerInputAdmissionSnapshotSha256 } from "./providerInputAdmission.js";
import type { V4Attempt, V4Session } from "./types.js";

export const PROGRAM_AMENDMENT_POLICY = Object.freeze(WORKFLOW_DEFINITION.programAmendmentPolicy);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const PROGRAM_AMENDMENT_BINDING = Object.freeze({ version: PROGRAM_AMENDMENT_POLICY.version, sha256: hash(PROGRAM_AMENDMENT_POLICY) });
const receiptKeys = "adoptedAt,binding,policyId,previousAttemptIds,previousRevision,previousSessionSha256,schemaVersion,sessionId,stageId";

export function validProgramAmendmentPolicy(value: unknown): boolean {
  return value === undefined || isDeepStrictEqual(value, PROGRAM_AMENDMENT_BINDING);
}

/** Full adoption provenance is checked by the store/controller; requests carry only their effective binding. */
export function hasProgramAmendmentPolicy(value: { programAmendmentPolicy?: unknown; programAmendmentAdoption?: { binding: unknown } }): boolean {
  if (!validProgramAmendmentPolicy(value.programAmendmentPolicy)
    || value.programAmendmentAdoption && (!validProgramAmendmentPolicy(value.programAmendmentAdoption.binding)
      || value.programAmendmentAdoption.binding === undefined || value.programAmendmentPolicy !== undefined))
    throw new TypeError("Unknown program amendment policy; no implicit migration.");
  return value.programAmendmentPolicy !== undefined || value.programAmendmentAdoption !== undefined;
}

/** Reuse the exact hydrated/compact payload commitment, with a separate policy domain. */
export function programAmendmentSnapshotSha256(session: V4Session): string {
  return hash(["v4-program-amendment-snapshot-v1", providerInputAdmissionSnapshotSha256(session)]);
}

export function programAmendmentAdoptionBlocker(session: V4Session): string | null {
  if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider)
    return "Program amendment adoption requires a manual research session.";
  if (session.programAmendmentPolicy !== undefined || session.programAmendmentAdoption !== undefined)
    return "Program amendment policy is already bound; replacement is forbidden.";
  if (session.stageId !== PROGRAM_AMENDMENT_POLICY.adoptionStageId || session.stages.programming_plan.requests !== 0
    || session.stages.programming_plan.acceptedArtifactIds.length !== 0
    || !["not_started", "active"].includes(session.stages.programming_plan.status)
    || session.attempts.some(attempt => attempt.stageId === "programming_plan")
    || session.artifacts.some(artifact => artifact.kind === "programming_plan"))
    return "Adopt program amendment policy only before the first Programming Plan request.";
  if (session.status !== "paused" || !session.forwardOperatorPaused || session.terminal || session.forwardCompletion
    || session.activeAttemptId !== null || session.activeCommandKey !== null || session.pendingWorkspaceTool
    || session.commands.some(command => command.status === "running")
    || session.artifacts.some(artifact => artifact.kind === "workflow_downgrade" || artifact.kind.startsWith("program_amendment_")
      || ["program_data_preparation", "program_execution", "computation_review", "evidence_synthesis"].includes(artifact.stageId))
    || session.attempts.some(attempt => ["dispatching", "waiting_manual", "response_recorded", "revision_requested", "outcome_unknown"].includes(attempt.status)
      || attempt.status === "tool_requested" && !attempt.workspaceToolCompletion))
    return "Program amendment adoption requires an operator-paused, idle, non-degraded pre-program checkpoint with no pending request, execution or tool.";
  return null;
}

export function validProgramAmendmentSession(session: V4Session): boolean {
  if (!validProgramAmendmentPolicy(session.programAmendmentPolicy)) return false;
  if (session.programAmendmentPolicy !== undefined && (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider)) return false;
  const receipt = session.programAmendmentAdoption;
  if (receipt === undefined) return true;
  return !!receipt && typeof receipt === "object" && !Array.isArray(receipt) && Object.keys(receipt).sort().join() === receiptKeys
    && session.programAmendmentPolicy === undefined && session.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID && !!session.manualProvider
    && receipt.schemaVersion === "v4-program-amendment-adoption-v1" && receipt.sessionId === session.id
    && receipt.policyId === PROGRAM_AMENDMENT_POLICY.id && isDeepStrictEqual(receipt.binding, PROGRAM_AMENDMENT_BINDING)
    && Number.isSafeInteger(receipt.previousRevision) && receipt.previousRevision >= 0 && receipt.previousRevision < session.revision
    && Number.isSafeInteger(receipt.adoptedAt) && receipt.adoptedAt >= session.createdAt
    && typeof receipt.previousSessionSha256 === "string" && /^[a-f0-9]{64}$/.test(receipt.previousSessionSha256)
    && receipt.stageId === PROGRAM_AMENDMENT_POLICY.adoptionStageId
    && Array.isArray(receipt.previousAttemptIds) && receipt.previousAttemptIds.length <= session.attempts.length
    && new Set(receipt.previousAttemptIds).size === receipt.previousAttemptIds.length
    && receipt.previousAttemptIds.every((id, index) => typeof id === "string" && !!id && session.attempts[index]?.id === id);
}

export function programAmendmentPolicyForAttempt(session: V4Session, attempt?: Pick<V4Attempt, "id">): V4Session["programAmendmentPolicy"] {
  if (!validProgramAmendmentSession(session)) throw new TypeError("Invalid program amendment binding or adoption receipt.");
  if (session.programAmendmentPolicy) return { ...session.programAmendmentPolicy };
  const receipt = session.programAmendmentAdoption;
  return receipt && (!attempt || !receipt.previousAttemptIds.includes(attempt.id)) ? { ...receipt.binding } : undefined;
}

/** Exactly one immutable receipt and a CAS revision change. No request, deadline or old payload changes. */
export function validProgramAmendmentAdoptionTransition(previous: V4Session, next: V4Session): boolean {
  if (!validProgramAmendmentSession(next) || !isDeepStrictEqual(previous.programAmendmentPolicy, next.programAmendmentPolicy)) return false;
  if (previous.programAmendmentAdoption !== undefined) return isDeepStrictEqual(previous.programAmendmentAdoption, next.programAmendmentAdoption);
  const receipt = next.programAmendmentAdoption;
  if (receipt === undefined) return true;
  if (programAmendmentAdoptionBlocker(previous) || receipt.previousRevision !== previous.revision || next.revision !== previous.revision + 1
    || receipt.stageId !== previous.stageId || receipt.adoptedAt < previous.lastObservedAt || receipt.adoptedAt >= previous.deadlineAt
    || previous.stages.programming_plan.startedAt !== null && receipt.adoptedAt >= previous.stages.programming_plan.startedAt + previous.limits.stageMs
    || !isDeepStrictEqual(receipt.previousAttemptIds, previous.attempts.map(attempt => attempt.id))) return false;
  try {
    if (receipt.previousSessionSha256 !== programAmendmentSnapshotSha256(previous)) return false;
    const restored = structuredClone(next); delete restored.programAmendmentAdoption; restored.revision = previous.revision;
    return isDeepStrictEqual(restored, previous);
  } catch { return false; }
}
