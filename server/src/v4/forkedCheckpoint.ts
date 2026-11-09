import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { WORKFLOW_DEFINITION } from "../generated/workflowDefinition.generated.js";
import type { V4Artifact, V4CallKind, V4Session, V4StageState } from "./types.js";
import { V4_STAGE_IDS, stageContract, effectiveManualProvider, manualProviderHash } from "./contract.js";
import { CONTEXT_RECOVERY_BINDING } from "./contextRecoveryPolicy.js";
import { CONTEXT_ADMISSION_BINDING } from "./contextAdmissionPolicy.js";
import { CONTEXT_ECONOMY_BINDING } from "./contextEconomyPolicy.js";
import { DATA_SOURCE_DISCOVERY_BINDING } from "./dataSourceDiscoveryPolicy.js";
import { RETRIEVAL_INCREMENT_BINDING } from "./retrievalIncrementPolicy.js";
import { DATA_SUPPLY_BINDING } from "./dataSupplyPolicy.js";
import { providerInputAdmissionForAttempt } from "./providerInputAdmission.js";
import { programAmendmentPolicyForAttempt } from "./programAmendmentPolicy.js";

export const FORKED_CHECKPOINT_SCHEMA = "v4-forked-checkpoint-v1";
export const FORKED_CHECKPOINT_KIND = "forked_checkpoint_record";
export const FORKED_CHECKPOINT_ORIGIN_ID = "forked-checkpoint:origin";
/** Later checkpoints bind execution receipts and reading notes to attempts; post-execution handoff uses linked continuation. */
export const LAST_FORKABLE_STAGE = "program_data_preparation";
export const MAX_FORK_ANCESTORS = 16;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
const zeroCalls = (calls: Record<V4CallKind, number>) => Object.fromEntries(Object.keys(calls).map(key => [key, 0])) as Record<V4CallKind, number>;
export interface ForkCheckpointInput { expectedRevision: number; requestId: string; fromStageId: string }
export type ForkedCheckpointLineage = NonNullable<V4Session["forkedFrom"]>;

export function forkedSessionId(sourceId: string, requestId: string): string {
  const value = hash(JSON.stringify([FORKED_CHECKPOINT_SCHEMA, sourceId, requestId]));
  return `v4-${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20, 32)}`;
}
/** Only this session's creation record is an origin. Nested copies are provenance, never stage outputs. */
export function forkedCheckpointOrigin(session: V4Session): V4Artifact | undefined {
  const origins = session.artifacts.filter(item => item.id === FORKED_CHECKPOINT_ORIGIN_ID || item.kind === FORKED_CHECKPOINT_KIND);
  const link = session.forkedFrom, origin = origins[0];
  if (!link) {
    if (origins.length) throw new Error("Fork provenance requires its creation-only lineage.");
    return;
  }
  const checkpoint = V4_STAGE_IDS.indexOf(link.checkpointStageId);
  if (origins.length !== 1 || origin.id !== FORKED_CHECKPOINT_ORIGIN_ID || origin.kind !== FORKED_CHECKPOINT_KIND
    || origin.author !== "local_mechanical" || origin.stageId !== link.startStageId || origin.sha256 !== hash(canonical(origin.content))
    || !isDeepStrictEqual(origin.content, link) || link.schemaVersion !== FORKED_CHECKPOINT_SCHEMA
    || !link.sourceSessionId || link.sourceSessionId === session.id || !Number.isSafeInteger(link.sourceRevision) || link.sourceRevision < 0
    || ![link.sourceSnapshotSha256, link.requestIdSha256].every(value => /^[a-f0-9]{64}$/.test(value))
    || checkpoint < 0 || V4_STAGE_IDS.indexOf(link.startStageId) <= checkpoint || link.budgetReset !== true
    || !Array.isArray(link.inheritedArtifacts) || new Set(link.inheritedArtifacts.map(item => item.id)).size !== link.inheritedArtifacts.length
    || link.inheritedArtifacts.some((item, index) => {
      const artifact = session.artifacts[index], stage = V4_STAGE_IDS.indexOf(artifact?.stageId);
      return !artifact || artifact.id !== item.id || artifact.sha256 !== item.sha256 || artifact.sha256 !== hash(canonical(artifact.content))
        || artifact.id === FORKED_CHECKPOINT_ORIGIN_ID || artifact.kind === FORKED_CHECKPOINT_KIND || stage < 0 || stage > checkpoint;
    }) || session.artifacts[link.inheritedArtifacts.length] !== origin)
    throw new Error("Fork provenance lost its exact origin or inherited prefix.");
  return origin;
}
function assertFrozenForkSource(session: V4Session, source: V4Session): void {
  forkedCheckpointOrigin(session);
  const link = session.forkedFrom!;
  const sourceOrigin = forkedCheckpointOrigin(source);
  const prefix = source.artifacts.filter(item => item.id !== FORKED_CHECKPOINT_ORIGIN_ID
    && V4_STAGE_IDS.indexOf(item.stageId) >= 0 && V4_STAGE_IDS.indexOf(item.stageId) <= V4_STAGE_IDS.indexOf(link.checkpointStageId));
  if (source.id !== link.sourceSessionId || source.revision !== link.sourceRevision || hash(JSON.stringify(source)) !== link.sourceSnapshotSha256
    || source.status !== link.sourceStatus || (source.terminal?.kind ?? null) !== link.sourceTerminalKind
    || source.totalRequests !== link.sourceTotalRequests || source.attempts.length !== link.sourceAttemptCount
    || !isDeepStrictEqual(link.sourceOrigin, sourceOrigin)
    || !isDeepStrictEqual(prefix, session.artifacts.slice(0, link.inheritedArtifacts.length)))
    throw new Error("Fork provenance source snapshot is unavailable, changed or inconsistent.");
}
export function validateForkedCheckpointSources(session: V4Session, sources: readonly V4Session[]): void {
  let current = session, index = 0;
  const seen = new Set([session.id]);
  while (forkedCheckpointOrigin(current)) {
    if (index >= MAX_FORK_ANCESTORS || seen.has(current.forkedFrom!.sourceSessionId)) throw new Error("Fork provenance exceeds its depth bound or contains a cycle.");
    const source = sources[index++];
    if (!source) throw new Error("Fork provenance requires every exact frozen source snapshot.");
    assertFrozenForkSource(current, source); seen.add(source.id); current = source;
  }
  if (index !== sources.length) throw new Error("Fork provenance contains an unrelated source snapshot.");
}
/** Loading is read-only and bounded. Current revisions never substitute for frozen ancestors. */
export async function readForkedCheckpointSources(session: V4Session, read: (id: string) => Promise<V4Session | null>): Promise<V4Session[]> {
  const sources: V4Session[] = [], seen = new Set([session.id]);
  let current = session;
  while (forkedCheckpointOrigin(current)) {
    const id = current.forkedFrom!.sourceSessionId;
    if (sources.length >= MAX_FORK_ANCESTORS || seen.has(id)) throw new Error("Fork provenance exceeds its depth bound or contains a cycle.");
    const source = await read(id);
    if (!source) throw new Error("Fork provenance requires every exact frozen source snapshot.");
    assertFrozenForkSource(current, source); sources.push(source); seen.add(id); current = source;
  }
  return sources;
}
/** Exact recorded stage output: accepted/failed origin, engine id, listed, required kind, intact hash. */
export function isRecordedStageOutput(session: Pick<V4Session, "stages">, artifact: V4Artifact): boolean {
  const origin = session.stages[artifact.stageId];
  return !!origin && ["accepted", "failed"].includes(origin.status) && artifact.id === `${artifact.stageId}:${artifact.kind}`
    && origin.acceptedArtifactIds.includes(artifact.id) && stageContract(artifact.stageId).requiredArtifactKinds.includes(artifact.kind)
    && artifact.sha256 === hash(canonical(artifact.content));
}
/** Stages the source skipped by an allowed forward skip declared at or before the checkpoint stay skipped in the fork. */
function keepsSkippedStage(source: V4Session, id: string, checkpointIndex: number): boolean {
  const skips = WORKFLOW_DEFINITION.forwardWorkflow.allowedForwardSkips as ReadonlyArray<{ stageId: string; skippedStageIds: readonly string[] }>;
  return source.stages[id].status === "skipped"
    && skips.some(skip => skip.skippedStageIds.includes(id) && V4_STAGE_IDS.indexOf(skip.stageId) <= checkpointIndex);
}
/** Explicit new session from an accepted checkpoint of an idle, unchanged source. Nothing is dispatched, re-executed or re-reviewed. */
export function buildForkedSession(source: V4Session, input: ForkCheckpointInput, at: number, ancestors: readonly V4Session[] = []): V4Session {
  if (typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160 || !Number.isSafeInteger(input.expectedRevision)
    || typeof input.fromStageId !== "string" || !V4_STAGE_IDS.includes(input.fromStageId))
    throw new TypeError("Fork requires an exact source revision, a known checkpoint stage and a unique request identity.");
  if (source.revision !== input.expectedRevision) throw new Error("Fork requires the exact current source revision.");
  if (source.dataDerivationAssessmentAdoption) throw new Error("A checkpoint protocol-adoption receipt belongs to its original session; fork is not supported for this profile.");
  if (source.artifacts.some(artifact => artifact.kind.startsWith("program_amendment_")))
    throw new Error("A program amendment history cannot be discarded or have its task-wide allowance reset by a checkpoint fork.");
  if (source.stageProtocolId !== "manual-research-v1" || !source.forwardRuntimePolicy || !source.manualProvider || !Number.isSafeInteger(at) || at < source.lastObservedAt)
    throw new Error("Fork supports only manual-research forward sessions with a pinned provider.");
  if (source.activeAttemptId || source.activeCommandKey || source.pendingWorkspaceTool || source.commands.some(command => command.status === "running"))
    throw new Error("Fork requires an idle source checkpoint.");
  const k = V4_STAGE_IDS.indexOf(input.fromStageId);
  if (k > V4_STAGE_IDS.indexOf(LAST_FORKABLE_STAGE)) throw new Error(`Fork checkpoints end at ${LAST_FORKABLE_STAGE}; post-execution handoff uses linked continuation.`);
  if (source.stages[input.fromStageId].status !== "accepted") throw new Error("The checkpoint stage must be accepted in the source.");
  validateForkedCheckpointSources(source, ancestors);
  if (ancestors.length >= MAX_FORK_ANCESTORS) throw new Error("Fork provenance exceeds its depth bound.");
  const sourceOrigin = forkedCheckpointOrigin(source);
  const prefix = source.artifacts.filter(artifact => artifact !== sourceOrigin && V4_STAGE_IDS.indexOf(artifact.stageId) >= 0 && V4_STAGE_IDS.indexOf(artifact.stageId) <= k);
  if (prefix.some(artifact => ["workflow_downgrade", "context_evidence_reading_note", "linked_continuation_record", FORKED_CHECKPOINT_KIND,
    "supplement_history_record", "supplement_history_manifest", "supplement_history_reading_note", "parent_primary_reuse_manifest"].includes(artifact.kind)
    || artifact.id.startsWith("parent-primary:")))
    throw new Error("Fork cannot inherit downgrade, reading-note or lineage records; choose an earlier accepted checkpoint.");
  for (const id of V4_STAGE_IDS.slice(0, k + 1)) {
    const stage = source.stages[id];
    if (!["accepted", "skipped"].includes(stage.status)) throw new Error(`Stage ${id} is ${stage.status}; every stage up to the checkpoint must be accepted or skipped.`);
    if (stage.status === "accepted") for (const kind of stageContract(id).requiredArtifactKinds) {
      const artifact = prefix.find(item => item.id === `${id}:${kind}`);
      if (!artifact || !isRecordedStageOutput(source, artifact)) throw new Error(`Stage ${id} lacks its exact recorded ${kind} output.`);
    }
  }
  let start = k + 1;
  while (start < V4_STAGE_IDS.length && keepsSkippedStage(source, V4_STAGE_IDS[start], k)) start++;
  if (start >= V4_STAGE_IDS.length) throw new Error("No stage remains after the checkpoint.");
  const startStageId = V4_STAGE_IDS[start];
  const provider = effectiveManualProvider(source);
  if (!provider) throw new Error("Fork requires an effective pinned provider declaration.");
  const providerInputPolicy = providerInputAdmissionForAttempt(source);
  const lineage: ForkedCheckpointLineage = { schemaVersion: FORKED_CHECKPOINT_SCHEMA, sourceSessionId: source.id, sourceRevision: source.revision,
    sourceSnapshotSha256: hash(JSON.stringify(source)), sourceStatus: source.status, sourceTerminalKind: source.terminal?.kind ?? null,
    checkpointStageId: input.fromStageId, startStageId, requestIdSha256: hash(input.requestId), createdAt: at,
    inheritedArtifacts: prefix.map(({ id, sha256 }) => ({ id, sha256 })), sourceTotalRequests: source.totalRequests, sourceAttemptCount: source.attempts.length,
    ...(sourceOrigin ? { sourceOrigin: structuredClone(sourceOrigin) } : {}),
    budgetReset: true,
    notice: "Explicit new session forked from an accepted checkpoint of an unchanged source session. Inherited artifacts are the original immutable accepted records and evidence, not new science, new reviews or re-execution. Request history and provider usage are not copied: this session starts a fresh request budget and clock, and the source's usage stays charged to the source. Inherited evidence keeps its original sourceInputFingerprint/readingBinding identities as provenance only. No calculation, retrieval or API call was dispatched by this operation." };
  const next = structuredClone(source);
  next.id = forkedSessionId(source.id, input.requestId); next.revision = 0; next.forkedFrom = lineage;
  next.manualProvider = structuredClone(provider); next.manualProviderSha256 = manualProviderHash(provider);
  next.contextRecoveryPolicy = { ...CONTEXT_RECOVERY_BINDING }; next.contextAdmissionPolicy = { ...CONTEXT_ADMISSION_BINDING }; next.contextEconomyPolicy = { ...CONTEXT_ECONOMY_BINDING };
  next.dataSupplyPolicy = { ...DATA_SUPPLY_BINDING };
  if (next.dataDerivationAssessmentPolicy) {
    next.dataSourceDiscoveryPolicy = { ...DATA_SOURCE_DISCOVERY_BINDING };
    next.retrievalIncrementPolicy = { ...RETRIEVAL_INCREMENT_BINDING };
  }
  delete next.dataStageHold;
  // This explicit new session has no inherited attempts. Preserve the source's
  // effective input policy as its creation binding, including legacy absence;
  // the original session's adoption receipt cannot be transplanted.
  if (providerInputPolicy) next.providerInputAdmissionPolicy = providerInputPolicy;
  else delete next.providerInputAdmissionPolicy;
  delete next.providerInputAdmissionAdoption;
  const programPolicy = programAmendmentPolicyForAttempt(source);
  if (programPolicy) next.programAmendmentPolicy = programPolicy;
  else delete next.programAmendmentPolicy;
  delete next.programAmendmentAdoption;
  for (const key of ["forwardCompletion", "stageStopBoundary", "pendingWorkspaceTool", "contextRecoveryLimit", "contextAdmissionAdoption", "capacityPolicyAdoption",
    "unacceptedStageRecoveries", "maintenanceStageRecoveries", "linkedContinuation"] as const) delete next[key];
  next.createdAt = at; next.lastObservedAt = at; next.deadlineAt = at + source.limits.taskMs;
  next.status = "paused"; next.forwardOperatorPaused = true; next.stageId = startStageId;
  next.activeAttemptId = null; next.activeCommandKey = null; next.commands = []; next.attempts = []; next.totalRequests = 0;
  next.nextCallKind = "author"; next.nextEligibleAt = at; next.repairIssues = []; next.terminal = null;
  next.artifacts = [...structuredClone(prefix), { id: FORKED_CHECKPOINT_ORIGIN_ID, stageId: startStageId, kind: FORKED_CHECKPOINT_KIND, author: "local_mechanical",
    content: structuredClone(lineage) as unknown as Record<string, unknown>, sha256: hash(canonical(lineage)) }];
  next.stages = Object.fromEntries(V4_STAGE_IDS.map((id, index): [string, V4StageState] => {
    const stage = source.stages[id], base = { requests: 0, calls: zeroCalls(stage.calls), startedAt: null };
    if (index <= k) return [id, { ...base, status: stage.status, acceptedArtifactIds: [...stage.acceptedArtifactIds], reason: stage.reason }];
    if (keepsSkippedStage(source, id, k)) return [id, { ...base, status: "skipped", acceptedArtifactIds: [], reason: stage.reason }];
    return [id, { ...base, status: "not_started", acceptedArtifactIds: [], reason: null }];
  }));
  return next;
}
