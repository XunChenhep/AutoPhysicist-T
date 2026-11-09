import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import { validateV4BlobRef, type V4BlobRef } from "./blobStore.js";
import { MANUAL_RESEARCH_PROTOCOL_ID } from "./manualResearchPolicy.js";
import type { V4Attempt, V4Session } from "./types.js";

export const PROVIDER_INPUT_ADMISSION_POLICY = Object.freeze(WORKFLOW_DEFINITION.providerInputAdmissionPolicy);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const PROVIDER_INPUT_ADMISSION_BINDING = Object.freeze({ version: PROVIDER_INPUT_ADMISSION_POLICY.version,
  sha256: hash(PROVIDER_INPUT_ADMISSION_POLICY) });
const RECEIPT_SCHEMA = "v4-provider-input-admission-adoption-v1";
const SNAPSHOT_SCHEMA = "v4-provider-input-adoption-payload-digests-v1";
const receiptKeys = "adoptedAt,binding,policyId,previousAttemptIds,previousRevision,previousSessionSha256,schemaVersion,sessionId,stageId";
const stageIds: readonly string[] = WORKFLOW_DEFINITION.navigatorStages.map(stage => stage.id);
const validBinding = (value: unknown) => value === undefined || isDeepStrictEqual(value, PROVIDER_INPUT_ADMISSION_BINDING);

/** Absence preserves historical byte admission. An unknown explicit binding never becomes a legacy fallback. */
export function hasProviderInputAdmission(value: { providerInputAdmissionPolicy?: unknown }): boolean {
  if (!validBinding(value.providerInputAdmissionPolicy)) throw new TypeError("Unknown provider input admission policy; no implicit migration.");
  return value.providerInputAdmissionPolicy !== undefined;
}

type Slot = { kind: "artifact_content" | "attempt_response" | "attempt_prepared_input"; index: number; blob: V4BlobRef };
type Wire = V4Session & { __v4CompactStorage?: { schemaVersion: string; slots: Slot[] } };
const marker = (value: unknown, index: number) => !!value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === 1 && (value as Record<string, unknown>).__v4BlobSlot === index;

/** Exact checkpoint commitment shared by hydrated sessions and verified compact journals. */
export function providerInputAdmissionSnapshotSha256(session: V4Session): string {
  const snapshot = structuredClone(session) as Wire;
  const compact = Object.hasOwn(snapshot, "__v4CompactStorage"), descriptor = snapshot.__v4CompactStorage;
  if (compact && (!descriptor || Object.keys(descriptor).sort().join() !== "schemaVersion,slots"
    || descriptor.schemaVersion !== "v4-compact-session-wire-v1" || !Array.isArray(descriptor.slots)))
    throw new TypeError("Invalid compact snapshot descriptor for provider input admission.");
  let position = 0;
  const payload = (kind: Slot["kind"], index: number, value: unknown): unknown => {
    const slotNumber = position++;
    if (!compact) return { schemaVersion: SNAPSHOT_SCHEMA, sha256: hash(value) };
    const slot = descriptor!.slots[slotNumber];
    if (!slot || Object.keys(slot).sort().join() !== "blob,index,kind" || slot.kind !== kind || slot.index !== index
      || !validateV4BlobRef(slot.blob) || (kind === "attempt_response" ? value !== `v4-blob-slot:${slotNumber}` : !marker(value, slotNumber)))
      throw new TypeError("Compact snapshot payload differs from its exact provider admission slot.");
    return { schemaVersion: SNAPSHOT_SCHEMA, sha256: slot.blob.sha256 };
  };
  for (const [index, artifact] of snapshot.artifacts.entries()) artifact.content = payload("artifact_content", index, artifact.content) as Record<string, unknown>;
  for (const [index, attempt] of snapshot.attempts.entries()) {
    if (attempt.response !== null) attempt.response = payload("attempt_response", index, attempt.response) as string;
    if (attempt.preparedInput !== undefined) attempt.preparedInput = payload("attempt_prepared_input", index, attempt.preparedInput) as V4Attempt["preparedInput"];
  }
  if (compact && descriptor!.slots.length !== position) throw new TypeError("Compact provider admission inventory is not exact.");
  delete snapshot.__v4CompactStorage;
  return hash([SNAPSHOT_SCHEMA, snapshot]);
}

/** Passive adoption requires an explicit idle checkpoint and cannot reinterpret a pending request. */
export function providerInputAdmissionAdoptionBlocker(session: V4Session): string | null {
  if (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider)
    return "Provider input admission is restricted to manual research sessions.";
  if (session.providerInputAdmissionPolicy !== undefined || session.providerInputAdmissionAdoption !== undefined)
    return "Provider input admission is already bound; no replacement adoption is allowed.";
  if (session.status !== "paused" || !session.forwardOperatorPaused || session.terminal || session.forwardCompletion
    || session.activeAttemptId !== null || session.activeCommandKey !== null || session.pendingWorkspaceTool
    || session.commands.some(command => command.status === "running")
    || session.attempts.some(attempt => ["dispatching", "waiting_manual", "response_recorded", "revision_requested"].includes(attempt.status)
      || attempt.status === "tool_requested" && !attempt.workspaceToolCompletion))
    return "Provider input admission requires an operator-paused nonterminal checkpoint with no active, prepared or pending request, tool or command.";
  if (session.attempts.filter(attempt => attempt.stageId === session.stageId).at(-1)?.status === "outcome_unknown")
    return "Provider input admission requires the latest current-stage unknown outcome to be explicitly handled first.";
  // Changing the fingerprint must not invalidate a reserved host-execution scope.
  // Compact journals cannot synchronously inspect receipt blobs, so use the same
  // conservative stage boundary as fixed-capacity adoption, without a blob bypass.
  if (session.stageId === "program_execution")
    return "Provider input admission cannot change an execution scope; finish the Program Execution checkpoint before adopting.";
  if (!stageIds.includes(session.stageId)) return "Provider input admission requires a registered workflow stage.";
  return null;
}

export function validProviderInputAdmissionSession(session: V4Session): boolean {
  if (!validBinding(session.providerInputAdmissionPolicy)) return false;
  if (session.providerInputAdmissionPolicy !== undefined && (session.stageProtocolId !== MANUAL_RESEARCH_PROTOCOL_ID || !session.manualProvider)) return false;
  const receipt = session.providerInputAdmissionAdoption;
  if (receipt === undefined) return true;
  return !!receipt && typeof receipt === "object" && !Array.isArray(receipt) && Object.keys(receipt).sort().join() === receiptKeys
    && session.providerInputAdmissionPolicy === undefined && session.stageProtocolId === MANUAL_RESEARCH_PROTOCOL_ID && !!session.manualProvider
    && receipt.schemaVersion === RECEIPT_SCHEMA && receipt.sessionId === session.id && receipt.policyId === PROVIDER_INPUT_ADMISSION_POLICY.id
    && isDeepStrictEqual(receipt.binding, PROVIDER_INPUT_ADMISSION_BINDING)
    && Number.isSafeInteger(receipt.previousRevision) && receipt.previousRevision >= 0 && receipt.previousRevision < session.revision
    && Number.isSafeInteger(receipt.adoptedAt) && receipt.adoptedAt >= session.createdAt
    && typeof receipt.previousSessionSha256 === "string" && /^[a-f0-9]{64}$/.test(receipt.previousSessionSha256)
    && stageIds.includes(receipt.stageId)
    && Array.isArray(receipt.previousAttemptIds) && receipt.previousAttemptIds.length <= session.attempts.length
    && new Set(receipt.previousAttemptIds).size === receipt.previousAttemptIds.length
    && receipt.previousAttemptIds.every((id, index) => typeof id === "string" && !!id && session.attempts[index]?.id === id);
}

/** Old attempts retain their historical preparation and admission, including after explicit adoption. */
export function providerInputAdmissionForAttempt(session: V4Session, attempt?: Pick<V4Attempt, "id">): V4Session["providerInputAdmissionPolicy"] {
  if (!validProviderInputAdmissionSession(session)) throw new TypeError("Invalid provider input admission policy or adoption receipt.");
  if (session.providerInputAdmissionPolicy) return { ...session.providerInputAdmissionPolicy };
  const receipt = session.providerInputAdmissionAdoption;
  return receipt && (!attempt || !receipt.previousAttemptIds.includes(attempt.id)) ? { ...receipt.binding } : undefined;
}

/** Only one immutable adoption receipt and the CAS revision may change; compact journals get the same exact check. */
export function validProviderInputAdmissionAdoptionTransition(previous: V4Session, next: V4Session): boolean {
  if (!validProviderInputAdmissionSession(next)
    || !isDeepStrictEqual(previous.providerInputAdmissionPolicy, next.providerInputAdmissionPolicy)) return false;
  if (previous.providerInputAdmissionAdoption !== undefined)
    return isDeepStrictEqual(previous.providerInputAdmissionAdoption, next.providerInputAdmissionAdoption);
  const receipt = next.providerInputAdmissionAdoption;
  if (receipt === undefined) return true;
  if (providerInputAdmissionAdoptionBlocker(previous) || receipt.previousRevision !== previous.revision || next.revision !== previous.revision + 1
    || receipt.stageId !== previous.stageId || receipt.adoptedAt < previous.lastObservedAt
    || !isDeepStrictEqual(receipt.previousAttemptIds, previous.attempts.map(attempt => attempt.id))) return false;
  try {
    if (receipt.previousSessionSha256 !== providerInputAdmissionSnapshotSha256(previous)) return false;
    const restored = structuredClone(next); delete restored.providerInputAdmissionAdoption; restored.revision = previous.revision;
    return isDeepStrictEqual(restored, previous);
  } catch { return false; }
}
