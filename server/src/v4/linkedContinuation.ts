import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { V4Session } from "./types.js";
import { CONTEXT_RECOVERY_BINDING } from "./contextRecoveryPolicy.js";
import { CONTEXT_ADMISSION_BINDING } from "./contextAdmissionPolicy.js";
import { V4_STAGE_IDS } from "./contract.js";
import { admittedExecutionArtifacts } from "./manualResearchProtocol.js";
import { validProviderInputAdmissionSession } from "./providerInputAdmission.js";
const hash = (v: string) => createHash("sha256").update(v).digest("hex");
const canonical = (x: unknown): string => Array.isArray(x) ? `[${x.map(canonical).join(",")}]`
  : x && typeof x === "object" ? `{${Object.entries(x).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}` : JSON.stringify(x) ?? "null";
export function linkedContinuationId(sourceId: string, requestId: string): string {
  const value = hash(JSON.stringify(["v4-linked-context-continuation-v1", sourceId, requestId]));
  return `v4-${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20, 32)}`;
}

/** Explicit new session, not terminal revival or arbitrary checkpoint import.
 * Only the earliest post-execution capacity failure with no later scientific
 * artifact qualifies. All inherited calls, valid evidence and adverse science
 * remain visible; no calculation or API is dispatched by this operation. */
export function buildLinkedContinuation(source: V4Session, input: { expectedRevision: number; requestId: string }, at: number): V4Session {
  if (!validProviderInputAdmissionSession(source)) throw new Error("Invalid provider input admission source policy or adoption receipt.");
  if (source.providerInputAdmissionAdoption)
    throw new Error("Provider input admission adoption belongs to its original session; a linked continuation cannot reinterpret inherited historical attempts.");
  if (source.programAmendmentAdoption || source.artifacts.some(artifact => artifact.kind.startsWith("program_amendment_")))
    throw new Error("Program amendment provenance belongs to its original session and cannot be reset by a linked continuation.");
  if (source.dataDerivationAssessmentAdoption)
    throw new Error("A checkpoint protocol-adoption receipt belongs to its original session. Cross-session continuation for this profile is not supported; no history was copied.");
  if (typeof input.requestId !== "string" || !input.requestId.trim() || input.requestId.length > 160
    || !Number.isSafeInteger(input.expectedRevision) || source.revision !== input.expectedRevision
    || !source.terminal || source.status !== "terminal" || source.stageId !== "final_report"
    || source.stageProtocolId !== "manual-research-v1" || !source.forwardRuntimePolicy || !source.manualProvider
    || source.activeAttemptId || source.activeCommandKey || source.pendingWorkspaceTool || !Number.isSafeInteger(at) || at < source.lastObservedAt)
    throw new Error("Linked continuation requires the exact sealed final checkpoint, explicit request identity and no active work.");
  const failed = source.forwardCompletion?.issues.find(i => i.kind === "technical_stop" && /context|capacity|input bytes/i.test(i.reason));
  if (failed?.stageId !== "program_execution" || source.stages.program_execution.requests !== 0)
    throw new Error("This continuation supports only a failed, uncalled post-execution context handoff, not arbitrary upstream replay or a repeated review.");
  const boundary = source.artifacts.findIndex(a => a.kind === "workflow_downgrade" && a.stageId === failed.stageId && a.content.reason === failed.reason);
  if (boundary < 0 || source.artifacts.slice(boundary).some(a => ["externally_supplied", "simulated_api"].includes(a.author)))
    throw new Error("Later scientific work cannot be discarded by a linked handoff continuation.");
  const prefix = source.artifacts.slice(0, boundary);
  if (!admittedExecutionArtifacts(prefix).length) throw new Error("No exact immutable calculation receipt is available to reuse.");
  const next = structuredClone(source), startIndex = V4_STAGE_IDS.indexOf("program_execution");
  const lineage = { schemaVersion: "v4-linked-context-continuation-v1", sourceSessionId: source.id, sourceRevision: source.revision,
    sourceSnapshotSha256: hash(JSON.stringify(source)), sourceFinalReportSha256: hash(source.terminal.reportText), sourceOutcome: source.terminal.kind,
    startStageId: "program_execution", requestIdSha256: hash(input.requestId), createdAt: at,
    inheritedRequests: source.totalRequests, inheritedAttemptCount: source.attempts.length,
    inheritedArtifacts: prefix.map(({ id, sha256 }) => ({ id, sha256 })),
    notice: "Explicit same-research continuation after technical input failure. Earlier stages, adverse scientific reviews and real calculation outputs are inherited, not newly executed or newly passed. The sealed original remains unchanged. Original provider usage stays charged; no independent review, new execution or publication readiness is implied." };
  next.id = linkedContinuationId(source.id, input.requestId); next.revision = 0;
  next.linkedContinuation = lineage;
  next.contextRecoveryPolicy = { ...CONTEXT_RECOVERY_BINDING }; delete next.contextRecoveryLimit;
  next.contextAdmissionPolicy = { ...CONTEXT_ADMISSION_BINDING }; delete next.contextAdmissionAdoption;
  // Existing request and stage counts stay charged. Only this explicitly new
  // session's future clock starts now; historical attempt deadlines never move.
  next.createdAt = at; next.lastObservedAt = at; next.deadlineAt = at + source.limits.taskMs;
  next.status = "paused"; next.forwardOperatorPaused = true; next.stageId = "program_execution";
  next.activeAttemptId = null; next.activeCommandKey = null; next.commands = []; next.terminal = null;
  next.nextCallKind = "author"; next.nextEligibleAt = at; next.repairIssues = [];
  delete next.stageStopBoundary; delete next.capacityPolicyAdoption;
  if (source.capacityPolicyAdoption) throw new Error("A migrated historical capacity declaration needs its own explicit continuation migration, not an implicit rewrite.");
  next.artifacts = structuredClone(prefix);
  next.artifacts.push({ id: "linked-continuation:origin", stageId: "program_execution", kind: "linked_continuation_record", author: "local_mechanical",
    content: lineage, sha256: hash(canonical(lineage)) });
  const priorIssues = source.forwardCompletion!.issues.slice(0, source.forwardCompletion!.issues.indexOf(failed));
  if (priorIssues.length) next.forwardCompletion = { outcome: priorIssues.find(i => i.kind !== "technical_stop")?.kind ?? "technical_stop", issues: structuredClone(priorIssues) };
  else delete next.forwardCompletion;
  for (const id of V4_STAGE_IDS.slice(startIndex)) {
    if (source.stages[id].requests || source.stages[id].acceptedArtifactIds.some(aid => prefix.some(a => a.id === aid)))
      throw new Error("Cannot renew a stage with an existing scientific/provider attempt through this handoff continuation.");
    next.stages[id] = { ...next.stages[id], status: "not_started", startedAt: null, acceptedArtifactIds: [], reason: null };
  }
  if (!isDeepStrictEqual(next.attempts, source.attempts) || next.totalRequests !== source.totalRequests)
    throw new Error("Inherited request history must stay exact.");
  return next;
}
