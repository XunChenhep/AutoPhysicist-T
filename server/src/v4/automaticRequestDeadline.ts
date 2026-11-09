import { NODE_TIMER_MAX_MS } from "../../../shared/workflow-timeouts.mjs";
import type { V4Attempt, V4Session } from "./types.js";
import type { V4AutomaticReceipt } from "./automaticStore.js";

/** An operational grant, never a rewritten dispatch claim or a scientific-budget renewal. */
export interface V4AutomaticRequestExtension {
  requestId: string; payloadSha256: string; recordedAt: number; previousDeadlineAt: number;
  effectiveDeadlineAt: number; requestedAdditionalMs: number; addedMs: number; hardDeadlineAt: number;
}
export interface V4AutomaticExtendInput {
  requestId: string; attemptId: string; expectedRevision: number; expectedTransportRevision: number;
  expectedDeadlineAt: number; additionalSeconds: number;
}
export function automaticEffectiveDeadline(receipt: Pick<V4AutomaticReceipt, "deadlineAt" | "requestExtensions">): number {
  return receipt.requestExtensions?.at(-1)?.effectiveDeadlineAt ?? receipt.deadlineAt;
}
export function automaticHardDeadline(session: V4Session, attempt: V4Attempt, startedAt: number): number {
  const stage = session.stages[attempt.stageId];
  if (!stage || stage.startedAt === null) throw new Error("The original stage clock is unavailable; no request deadline can be extended.");
  const deadline = Math.min(attempt.deadlineAt, stage.startedAt + session.limits.stageMs, session.deadlineAt, startedAt + NODE_TIMER_MAX_MS);
  if (!Number.isSafeInteger(deadline)) throw new Error("The fixed request/stage/task deadline is invalid.");
  return deadline;
}
/** Only an explicit durable grant may move this timer. No progress-based lease renewal. */
export class V4ActiveRequestDeadline {
  deadlineAt: number;
  timedOut = false;
  acceptingExtensions = true;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  constructor(deadlineAt: number, readonly abort: AbortController, private readonly now: () => number) {
    this.deadlineAt = deadlineAt; this.arm();
  }
  extend(deadlineAt: number): boolean {
    if (!this.acceptingExtensions || this.timedOut || this.abort.signal.aborted || this.now() >= this.deadlineAt || deadlineAt <= this.deadlineAt) return false;
    this.deadlineAt = deadlineAt; this.arm(); return true;
  }
  expire(): void { this.timedOut = true; this.acceptingExtensions = false; this.abort.abort(); }
  dispose(): void { this.acceptingExtensions = false; this.generation++; if (this.timer) clearTimeout(this.timer); }
  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    const generation = ++this.generation;
    this.timer = setTimeout(() => { if (generation === this.generation && !this.abort.signal.aborted) this.expire(); },
      Math.max(1, Math.min(NODE_TIMER_MAX_MS, this.deadlineAt - this.now())));
    this.timer.unref?.();
  }
}
