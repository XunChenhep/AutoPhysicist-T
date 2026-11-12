import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { validateV4BlobRef, type V4BlobRef } from "./blobStore.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING, DATA_DERIVATION_ASSESSMENT_POLICY, validDataDerivationAssessmentPolicy } from "./dataDerivationAssessmentPolicy.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import type { V4Attempt, V4Session } from "./types.js";

export const DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID = WORKFLOW_DEFINITION.dataDerivationAssessmentAdoptionPolicy.version;
const RECEIPT_SCHEMA = "v4-data-derivation-assessment-adoption-v1";
const SNAPSHOT_SCHEMA = "v4-data-derivation-adoption-payload-digests-v1";
const SHA256 = /^[a-f0-9]{64}$/;
const stageIds: readonly string[] = DATA_DERIVATION_ASSESSMENT_POLICY.stageIds;
const workflowStages = WORKFLOW_DEFINITION.navigatorStages.map(stage => stage.id as string);
const receiptKeys = "adoptedAt,binding,policyId,previousAttemptIds,previousRevision,previousSessionSha256,schemaVersion,sessionId,stageId";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type Slot = { kind: "artifact_content" | "attempt_response" | "attempt_prepared_input"; index: number; blob: V4BlobRef };
type Wire = V4Session & { __v4CompactStorage?: { schemaVersion: string; slots: Slot[] } };
const marker = (value: unknown, index: number) => !!value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === 1 && (value as Record<string, unknown>).__v4BlobSlot === index;

/** Exact snapshot commitment, identical for hydrated JSON and its verified compact journal.
 * Payload JSON is hashed exactly as the blob store writes it; no field, whitespace inside
 * strings, historical response, ordering, deadline or counter is discarded. */
export function dataDerivationAssessmentAdoptionSnapshotSha256(session: V4Session): string {
  const snapshot = structuredClone(session) as Wire;
  const compact = Object.hasOwn(snapshot, "__v4CompactStorage"), descriptor = snapshot.__v4CompactStorage;
  if (compact && (!descriptor || Object.keys(descriptor).sort().join() !== "schemaVersion,slots"
    || descriptor.schemaVersion !== "v4-compact-session-wire-v1" || !Array.isArray(descriptor.slots)))
    throw new TypeError("Invalid compact snapshot descriptor for Data and Derivation adoption.");
  let position = 0;
  const payload = (kind: Slot["kind"], index: number, value: unknown): unknown => {
    const slotNumber = position++;
    if (!compact) return { schemaVersion: SNAPSHOT_SCHEMA, sha256: hash(value) };
    const slot = descriptor!.slots[slotNumber];
    if (!slot || Object.keys(slot).sort().join() !== "blob,index,kind" || slot.kind !== kind || slot.index !== index
      || !validateV4BlobRef(slot.blob) || (kind === "attempt_response" ? value !== `v4-blob-slot:${slotNumber}` : !marker(value, slotNumber)))
      throw new TypeError("Compact snapshot payload differs from its exact adoption slot.");
    return { schemaVersion: SNAPSHOT_SCHEMA, sha256: slot.blob.sha256 };
  };
  for (const [index, artifact] of snapshot.artifacts.entries()) artifact.content = payload("artifact_content", index, artifact.content) as Record<string, unknown>;
  for (const [index, attempt] of snapshot.attempts.entries()) {
    if (attempt.response !== null) attempt.response = payload("attempt_response", index, attempt.response) as string;
    if (attempt.preparedInput !== undefined) attempt.preparedInput = payload("attempt_prepared_input", index, attempt.preparedInput) as V4Attempt["preparedInput"];
  }
  if (compact && descriptor!.slots.length !== position) throw new TypeError("Compact snapshot adoption inventory is not exact.");
  delete snapshot.__v4CompactStorage;
  return hash([SNAPSHOT_SCHEMA, snapshot]);
}

/** Eligibility is purely operational: it never accepts or repairs a scientific result. */
export function dataDerivationAssessmentAdoptionBlocker(session: V4Session): string | null {
  if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider)
    return "Data and Derivation adoption is restricted to manual research sessions.";
  if (session.dataDerivationAssessmentPolicy !== undefined || session.dataDerivationAssessmentAdoption !== undefined)
    return "Data and Derivation assessment is already bound; no replacement adoption is allowed.";
  if (session.status !== "paused" || !session.forwardOperatorPaused || session.terminal || session.forwardCompletion
    || session.activeAttemptId !== null || session.activeCommandKey !== null || session.pendingWorkspaceTool
    || session.commands.some(command => command.status === "running")
    || session.attempts.some(attempt => ["dispatching", "waiting_manual", "response_recorded", "revision_requested"].includes(attempt.status)
      || attempt.status === "tool_requested" && !attempt.workspaceToolCompletion))
    return "Data and Derivation adoption requires an operator-paused nonterminal checkpoint with no active, prepared or pending request, tool or command.";
  const index = workflowStages.indexOf(session.stageId);
  if (index < 0 || index > workflowStages.indexOf("data_need_check")
    || stageIds.some(id => !session.stages[id] || !["not_started", "active"].includes(session.stages[id].status) || session.stages[id].acceptedArtifactIds.length > 0)
    || session.attempts.some(attempt => stageIds.includes(attempt.stageId) && attempt.status === "accepted")
    || session.artifacts.some(artifact => stageIds.includes(artifact.stageId) && artifact.author === "simulated_api"))
    return "Data and Derivation adoption cannot reinterpret an accepted artifact, completed stage or downstream checkpoint.";
  return null;
}

export function validDataDerivationAssessmentAdoptionSession(session: V4Session): boolean {
  if (!validDataDerivationAssessmentPolicy(session.dataDerivationAssessmentPolicy)) return false;
  const receipt = session.dataDerivationAssessmentAdoption;
  if (receipt === undefined) return true;
  return !!receipt && typeof receipt === "object" && !Array.isArray(receipt) && Object.keys(receipt).sort().join() === receiptKeys
    && session.dataDerivationAssessmentPolicy === undefined && session.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID && !!session.manualProvider
    && receipt.schemaVersion === RECEIPT_SCHEMA && receipt.sessionId === session.id && receipt.policyId === DATA_DERIVATION_ASSESSMENT_ADOPTION_POLICY_ID
    && isDeepStrictEqual(receipt.binding, DATA_DERIVATION_ASSESSMENT_BINDING)
    && Number.isSafeInteger(receipt.previousRevision) && receipt.previousRevision >= 0 && receipt.previousRevision < session.revision
    && Number.isSafeInteger(receipt.adoptedAt) && receipt.adoptedAt >= session.createdAt
    && typeof receipt.previousSessionSha256 === "string" && SHA256.test(receipt.previousSessionSha256)
    && workflowStages.indexOf(receipt.stageId) >= 0 && workflowStages.indexOf(receipt.stageId) <= workflowStages.indexOf("data_need_check")
    && Array.isArray(receipt.previousAttemptIds) && receipt.previousAttemptIds.length <= session.attempts.length
    && new Set(receipt.previousAttemptIds).size === receipt.previousAttemptIds.length
    && receipt.previousAttemptIds.every((id, index) => typeof id === "string" && !!id && session.attempts[index]?.id === id);
}

/** Returns a detached effective binding; old prepared attempts retain their old protocol. */
export function effectiveDataDerivationAssessmentPolicy(session: V4Session, attempt?: Pick<V4Attempt, "id">): V4Session["dataDerivationAssessmentPolicy"] {
  if (!validDataDerivationAssessmentAdoptionSession(session)) throw new TypeError("Invalid Data and Derivation assessment adoption receipt.");
  if (session.dataDerivationAssessmentPolicy) return { ...session.dataDerivationAssessmentPolicy };
  const receipt = session.dataDerivationAssessmentAdoption;
  return receipt && (!attempt || !receipt.previousAttemptIds.includes(attempt.id)) ? { ...receipt.binding } : undefined;
}

/** Shared journal/controller guard. Validates hydrated and compact snapshots without a SHA bypass. */
export function validDataDerivationAssessmentAdoptionTransition(previous: V4Session, next: V4Session): boolean {
  if (!validDataDerivationAssessmentAdoptionSession(next)) return false;
  if (previous.dataDerivationAssessmentAdoption !== undefined)
    return isDeepStrictEqual(previous.dataDerivationAssessmentAdoption, next.dataDerivationAssessmentAdoption);
  const receipt = next.dataDerivationAssessmentAdoption;
  if (receipt === undefined) return true;
  if (dataDerivationAssessmentAdoptionBlocker(previous) || receipt.previousRevision !== previous.revision || next.revision !== previous.revision + 1
    || receipt.stageId !== previous.stageId || receipt.adoptedAt < previous.lastObservedAt
    || !isDeepStrictEqual(receipt.previousAttemptIds, previous.attempts.map(attempt => attempt.id))) return false;
  try {
    if (receipt.previousSessionSha256 !== dataDerivationAssessmentAdoptionSnapshotSha256(previous)) return false;
    const restored = structuredClone(next); delete restored.dataDerivationAssessmentAdoption; restored.revision = previous.revision;
    return isDeepStrictEqual(restored, previous);
  } catch { return false; }
}
