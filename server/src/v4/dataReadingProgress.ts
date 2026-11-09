import { dataReadingCompletionEnabled } from "./dataSupplyPolicy.js";
import { readingProgressSummary } from "./fullTextReading.js";
import { hasForwardRuntimePolicy, remainingTaskRequests, stageCallLimit } from "./forwardRuntimePolicy.js";
import type { V4Session } from "./types.js";
import type { DataReadingView } from "../../../shared/data-reading-progress.js";
export type { DataReadingView } from "../../../shared/data-reading-progress.js";

/** Read-only UI facts. This neither reserves a call nor certifies scientific reading. */
export function dataReadingProgress(session: V4Session, now: number): DataReadingView | null {
  if (!dataReadingCompletionEnabled(session)) return null;
  const progress = readingProgressSummary(session), stage = session.stages.data_intake_validation;
  const requests = Math.max(0, Math.min(session.limits.stageRequests - stage.requests,
    hasForwardRuntimePolicy(session) ? remainingTaskRequests(session) : session.limits.taskRequests - session.totalRequests));
  const artifactAccess = Math.max(0, stageCallLimit(session, "artifact_access") - stage.calls.artifact_access);
  const deadlineAt = Math.min(session.deadlineAt, stage.startedAt === null ? Infinity : stage.startedAt + session.limits.stageMs);
  const minimumRequests = progress.pendingResources > 0 ? 2 : 1;
  const minimumAccess = minimumRequests - (session.nextCallKind === "artifact_access" ? 0 : 1);
  const exhausted = now >= deadlineAt || requests < minimumRequests || artifactAccess < minimumAccess;
  const next = session.activeAttemptId ? "waiting_current_request"
    : exhausted ? "capacity_hold"
    : session.dataStageHold ? "inspect_hold"
    : progress.pendingResources > 0 ? "continue_reading" : "assess";
  return { ...progress, remaining: { requests, artifactAccess }, deadlineAt, minimumRequests,
    next, reason: session.dataStageHold?.reason ?? null,
    // Counts are necessary, not sufficient: exact complete-input preflight still runs on explicit continuation.
    preparationRequired: true as const };
}
