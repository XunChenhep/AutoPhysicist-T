// The derived JSON of delivered stages (GET /tasks/:id/stages/:stageId; pure reads) that the Artifact Actions
// of a lightweight task use for the TEX link, earlier PDFs and Supporting Files (interface adaptation UI-04,
// UI-23; feature list FP-A01, FP-A02, FP-A05). M6 review, batch 4:
// - each stage is read on its own, when its own delivery signature changes (a delivery, a PDF job, a new
//   attempt), not every delivered stage whenever any one changes (each answer carries the stage body in full);
// - a failed read keeps what was read before for that stage and is sent again at a later poll of the task
//   (the task view's displayOrder), so one failed read never hides a stage's files until another stage changes;
// - the card says when its stage's current files could not be read, instead of showing them as absent.
// Pure functions: the component holds the cache and sends the reads.
import type { LightweightSession } from "./projection";
import type { LightweightStagePresentation } from "./types";

type Delivery = LightweightSession["lwProjection"]["deliveries"][number];

/** A stage and the signature of its delivery that its derived JSON is read for. */
export interface LightweightPresentationRead { stageId: string; signature: string }

export interface LightweightPresentationEntry {
  /** The last successful read (possibly for an earlier signature), the signature it was read for and its request number. */
  value: LightweightStagePresentation | null; valueSignature: string | null; valueRequest: number;
  /** The last failed read: its signature, the task poll (displayOrder) at which it was sent, its request number and message. */
  failure: { signature: string; poll: number; request: number; message: string } | null;
}
export type LightweightPresentationCache = Readonly<Record<string, LightweightPresentationEntry>>;

/** What changes a stage's derived JSON: its delivery and its PDF state (status, current attempt, number of attempts). */
export function lightweightPresentationSignature(delivery: Pick<Delivery, "deliveredAt" | "pdf">): string {
  return JSON.stringify([delivery.deliveredAt, delivery.pdf.status, delivery.pdf.current?.attemptId ?? null, delivery.pdf.attempts]);
}

/**
 * The reads to send now: stages not yet read for their current signature, except those whose read for that
 * signature already failed at this poll (they are sent again once the task has been polled again).
 */
export function lightweightPresentationsDue(wanted: readonly LightweightPresentationRead[], cache: LightweightPresentationCache, poll: number): LightweightPresentationRead[] {
  return wanted.filter(item => {
    const entry = cache[item.stageId];
    if (entry?.valueSignature === item.signature) return false;
    return !(entry?.failure && entry.failure.signature === item.signature && entry.failure.poll >= poll);
  });
}

/**
 * Adopts one answered read. A later request wins over an earlier one whatever order they arrive in; a failure
 * never removes the value read before, it is only recorded (for the card's line and for the next attempt).
 */
export function mergeLightweightPresentationRead(cache: LightweightPresentationCache, read: LightweightPresentationRead & { request: number; poll: number;
  outcome: { ok: true; value: LightweightStagePresentation } | { ok: false; message: string } }): LightweightPresentationCache {
  const entry: LightweightPresentationEntry = cache[read.stageId] ?? { value: null, valueSignature: null, valueRequest: -1, failure: null };
  if (read.outcome.ok) {
    if (read.request <= entry.valueRequest) return cache;
    const failure = entry.failure && entry.failure.request > read.request ? entry.failure : null;
    return { ...cache, [read.stageId]: { value: read.outcome.value, valueSignature: read.signature, valueRequest: read.request, failure } };
  }
  if (read.request <= entry.valueRequest || (entry.failure && read.request <= entry.failure.request)) return cache;
  return { ...cache, [read.stageId]: { ...entry, failure: { signature: read.signature, poll: read.poll, request: read.request, message: read.outcome.message } } };
}

/** The card's line when its stage's current files could not be read; null when they were read (or not yet tried). */
export function lightweightPresentationProblem(entry: LightweightPresentationEntry | undefined, signature: string): string | null {
  if (!entry?.failure || entry.failure.signature !== signature || entry.valueSignature === signature) return null;
  return entry.value
    ? `The stage's files could not be read again (${entry.failure.message}); the files listed are from the previous read. The page reads them again at its next refresh.`
    : `The stage's files could not be read (${entry.failure.message}); TEX, earlier PDFs and supporting files appear once they are read. The page reads them again at its next refresh.`;
}
