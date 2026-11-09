import type { V4OriginalSession, V4WorkspaceRuntime } from "./v4OriginalProjection";

export type V4WorkspaceApiReceipt = NonNullable<V4WorkspaceRuntime["automatic"]>["receipts"][number];

/** The manual journal's paused wait is in flight only while this exact transport is owned. */
export function selectV4ActiveApiReceipt(session: V4OriginalSession | null, runtime: V4WorkspaceRuntime | null): V4WorkspaceApiReceipt | null {
  if (!session || !runtime) return null;
  const checkpoint = session.v4Projection;
  if (checkpoint.terminalKind !== null || !["paused", "running"].includes(checkpoint.status)
    || !checkpoint.activeAttemptId || checkpoint.activeAttemptStatus !== "waiting_manual"
    || runtime.busy !== true || runtime.error !== null || runtime.automatic?.binding?.enabled !== true
    || runtime.automatic.sessionId !== session.id) return null;
  const receipts = runtime.automatic.receipts.filter(receipt => receipt.attemptId === checkpoint.activeAttemptId);
  if (receipts.length !== 1 || receipts[0].status !== "dispatching" || receipts[0].error !== null
    || receipts[0].completedAt != null || receipts[0].responseSha256 != null) return null;
  return receipts[0];
}

export interface V4RequestTiming {
  kind?: "program_execution";
  sessionId: string;
  attemptId: string;
  stageId: string;
  startedAt: number;
  originalDeadlineAt: number;
  /** The recorded deadline after any explicitly authorized, bounded extensions. */
  deadlineAt: number;
  /** Unknown on legacy receipts. The effective deadline is still its recorded deadline. */
  requestTimeoutMs: number | null;
  elapsedSeconds: number;
  remainingSeconds: number;
  /** Only the recorded time boundary elapsed; this never declares transport completion. */
  expired: boolean;
}
const timestamp = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Pure display calculation: no browser-start fallback, persistence, extension or provider action. */
export function projectV4RequestTiming(session: V4OriginalSession | null, runtime: V4WorkspaceRuntime | null, nowMs: number): V4RequestTiming | null {
  const receipt = selectV4ActiveApiReceipt(session, runtime);
  if (!session || !receipt) return null;
  const checkpoint = session.v4Projection;
  const { startedAt, deadlineAt: originalDeadlineAt, requestTimeoutMs } = receipt;
  if (!timestamp(nowMs) || !timestamp(startedAt) || !timestamp(originalDeadlineAt)
    || !timestamp(checkpoint.activeAttemptStartedAt) || !timestamp(checkpoint.activeAttemptDeadlineAt)
    || !timestamp(checkpoint.deadlineAt) || startedAt < checkpoint.activeAttemptStartedAt
    || originalDeadlineAt <= startedAt || originalDeadlineAt > checkpoint.activeAttemptDeadlineAt || originalDeadlineAt > checkpoint.deadlineAt
    || nowMs < startedAt) return null;
  if (requestTimeoutMs !== undefined && (!timestamp(requestTimeoutMs) || requestTimeoutMs === 0
    || !Number.isSafeInteger(startedAt + requestTimeoutMs)
    || originalDeadlineAt !== Math.min(checkpoint.activeAttemptDeadlineAt, checkpoint.deadlineAt, checkpoint.stageDeadlineAt ?? Infinity, startedAt + requestTimeoutMs))) return null;
  if (checkpoint.stageDeadlineAt != null && (!timestamp(checkpoint.stageDeadlineAt) || originalDeadlineAt > checkpoint.stageDeadlineAt)) return null;
  let deadlineAt = originalDeadlineAt, lastRecordedAt = startedAt;
  if (receipt.requestExtensions !== undefined) {
    if (!Array.isArray(receipt.requestExtensions)) return null;
    const requestIds = new Set<string>();
    for (const extension of receipt.requestExtensions) {
      if (!extension || typeof extension.requestId !== "string" || !extension.requestId || requestIds.has(extension.requestId)
        || typeof extension.payloadSha256 !== "string" || !/^[a-f0-9]{64}$/.test(extension.payloadSha256)
        || !timestamp(extension.recordedAt) || extension.recordedAt < lastRecordedAt || extension.recordedAt >= deadlineAt || extension.recordedAt > nowMs
        || extension.previousDeadlineAt !== deadlineAt || !timestamp(extension.effectiveDeadlineAt)
        || ![1800000, 3600000].includes(extension.requestedAdditionalMs) || !timestamp(extension.addedMs)
        || extension.addedMs === 0 || extension.addedMs > extension.requestedAdditionalMs
        || extension.effectiveDeadlineAt - deadlineAt !== extension.addedMs || !timestamp(extension.hardDeadlineAt)
        || extension.effectiveDeadlineAt > extension.hardDeadlineAt || extension.hardDeadlineAt > checkpoint.activeAttemptDeadlineAt
        || extension.hardDeadlineAt > checkpoint.deadlineAt || extension.hardDeadlineAt > (checkpoint.stageDeadlineAt ?? Infinity)) return null;
      requestIds.add(extension.requestId); deadlineAt = extension.effectiveDeadlineAt; lastRecordedAt = extension.recordedAt;
    }
  }
  if ((receipt.effectiveDeadlineAt ?? originalDeadlineAt) !== deadlineAt) return null;
  return {
    sessionId: session.id, attemptId: receipt.attemptId, stageId: checkpoint.stageId,
    startedAt, originalDeadlineAt, deadlineAt, requestTimeoutMs: requestTimeoutMs ?? null,
    elapsedSeconds: Math.floor((nowMs - startedAt) / 1000),
    remainingSeconds: Math.max(0, Math.ceil((deadlineAt - nowMs) / 1000)),
    expired: nowMs >= deadlineAt,
  };
}

/** The existing timer also presents real program runs; an API receipt is never synthesized. */
export function projectV4ExecutionTiming(session: V4OriginalSession | null, runtime: V4WorkspaceRuntime | null, nowMs: number): V4RequestTiming | null {
  const run = runtime?.execution, checkpoint = session?.v4Projection;
  if (!session || !runtime || !checkpoint || !run || checkpoint.stageId !== "program_execution" || checkpoint.terminalKind !== null
    || checkpoint.activeAttemptId !== null || !runtime.busy || runtime.error !== null || run.sessionId !== session.id
    || !["reserved", "running"].includes(run.status) || run.receiptSha256 !== null
    || !Number.isSafeInteger(run.revision) || run.revision < 0 || !/^[a-f0-9]{64}$/.test(run.scopeSha256)
    || typeof run.runId !== "string" || !/^run-[1-9][0-9]{0,8}$/.test(run.runId) || !timestamp(nowMs) || !timestamp(run.initiatedAt)
    || !timestamp(run.timeoutMs) || run.timeoutMs === 0 || !timestamp(run.originalDeadlineAt)
    || !Number.isSafeInteger(run.initiatedAt + run.timeoutMs) || !timestamp(checkpoint.deadlineAt)
    || run.hardDeadlineAt !== null && (!timestamp(run.hardDeadlineAt) || run.hardDeadlineAt <= run.initiatedAt)
    || checkpoint.stageDeadlineAt != null && !timestamp(checkpoint.stageDeadlineAt)
    || run.hardDeadlineAt !== null && (run.hardDeadlineAt > checkpoint.deadlineAt || run.hardDeadlineAt > (checkpoint.stageDeadlineAt ?? Infinity))
    || run.originalDeadlineAt <= run.initiatedAt
    || run.originalDeadlineAt !== Math.min(run.initiatedAt + run.timeoutMs, run.hardDeadlineAt ?? Infinity)
    || run.originalDeadlineAt > checkpoint.deadlineAt || nowMs < run.initiatedAt
    || run.startedAt !== null && (!timestamp(run.startedAt) || run.startedAt < run.initiatedAt || run.startedAt > nowMs)
    || !Array.isArray(run.deadlineExtensions) || run.deadlineExtensions.length > 100
    || !Array.isArray(run.deadlineDeliveries) || run.deadlineDeliveries.length > run.deadlineExtensions.length) return null;
  // A durable grant and its delivery are different facts. Slow/failed delivery
  // must keep the old visible countdown instead of hiding it or adding time.
  let grantedDeadline = run.originalDeadlineAt, recordedAt = run.initiatedAt;
  const ids = new Set<string>();
  for (const extension of run.deadlineExtensions) {
    if (!extension || !/^[a-f0-9]{64}$/.test(extension.requestIdSha256) || ids.has(extension.requestIdSha256)
      || extension.provenance !== "explicit_user_extension" || !timestamp(extension.recordedAt)
      || extension.recordedAt < recordedAt || extension.recordedAt >= grantedDeadline || extension.recordedAt > nowMs
      || extension.previousDeadlineAt !== grantedDeadline || ![1800000, 3600000].includes(extension.additionalMs)
      || !timestamp(extension.effectiveDeadlineAt)
      || extension.effectiveDeadlineAt !== grantedDeadline + extension.additionalMs) return null;
    ids.add(extension.requestIdSha256); grantedDeadline = extension.effectiveDeadlineAt; recordedAt = extension.recordedAt;
  }
  const deliveries = new Map<string, typeof run.deadlineDeliveries[number]>();
  let deliveredAt = run.initiatedAt, lastDeliveredIndex = -1;
  for (const delivery of run.deadlineDeliveries) {
    const index = run.deadlineExtensions.findIndex(extension => extension.requestIdSha256 === delivery?.requestIdSha256);
    const extension = run.deadlineExtensions[index];
    if (!delivery || !extension || deliveries.has(delivery.requestIdSha256) || index <= lastDeliveredIndex
      || !timestamp(delivery.recordedAt) || delivery.recordedAt < extension.recordedAt || delivery.recordedAt < deliveredAt || delivery.recordedAt > nowMs
      || !["applied", "not_applied"].includes(delivery.status) || !(delivery.reason === null || typeof delivery.reason === "string")
      || delivery.status === "applied" && delivery.recordedAt >= extension.previousDeadlineAt) return null;
    deliveries.set(delivery.requestIdSha256, delivery); deliveredAt = delivery.recordedAt; lastDeliveredIndex = index;
  }
  let deadline = run.originalDeadlineAt;
  for (const extension of run.deadlineExtensions) {
    if (deliveries.get(extension.requestIdSha256)?.status !== "applied") break;
    deadline = extension.effectiveDeadlineAt;
  }
  if (grantedDeadline !== run.deadlineAt || deadline !== run.effectiveDeadlineAt || grantedDeadline > checkpoint.deadlineAt
    || grantedDeadline > (checkpoint.stageDeadlineAt ?? Infinity) || grantedDeadline > (run.hardDeadlineAt ?? Infinity)) return null;
  return { kind: "program_execution", sessionId: session.id, attemptId: run.runId, stageId: "program_execution",
    startedAt: run.initiatedAt, originalDeadlineAt: run.originalDeadlineAt, deadlineAt: deadline, requestTimeoutMs: run.timeoutMs,
    elapsedSeconds: Math.floor((nowMs - run.initiatedAt) / 1000), remainingSeconds: Math.max(0, Math.ceil((deadline - nowMs) / 1000)), expired: nowMs >= deadline };
}
