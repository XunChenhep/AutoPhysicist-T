// The record of completed redos (implementation plan M10a item 3; charter 4). run/redo-history.jsonl gets one line
// per completed redo: the stage redone, where its earlier delivery is kept, and the calls that pass made (and any
// call of the next stage that never left the engine). Those calls stay in calls/ and keep counting toward the
// request budget (calls and usage accumulate); they no longer belong to the stage's current pass, so the stage's
// history, its next delivery record and the stop boundary see only the calls made after the redo. Only the engine
// writes this file (redo.ts); it is append-only and read by the call records (calls.ts) and the view.
import { taskRuntime } from "./control.js";
import { readRunRecords } from "./events.js";
import { isStageId, type StageId } from "./stages.js";
import type { FileRunStore } from "./store.js";

export const REDO_HISTORY_PATH = "run/redo-history.jsonl";
/** The intent of the redo in progress (redo.ts writes it; kept here so the PDF queue and linked runs read it without the redo module). */
export const REDO_INTENT_PATH = "run/redo-intent.json";

/**
 * The redo whose intent is pending (M10a review, batch 2): the stage is still listed as delivered in run/state.json while
 * its directories may already be in history/; the next operation of the task, or the restart, completes or rolls it back.
 * null when there is none. A record that cannot be read is the caller's to handle (StorageIoError or a parse error).
 */
export async function pendingRedo(store: FileRunStore): Promise<{ redoId: string; stageId: StageId } | null> {
  const intent = await store.readOptionalJson<{ status?: unknown; stageId?: unknown; redoId?: unknown }>(REDO_INTENT_PATH);
  return intent?.status === "pending" && isStageId(intent.stageId) ? { redoId: String(intent.redoId ?? ""), stageId: intent.stageId } : null;
}

export interface RedoHistoryLine {
  schemaVersion: 1;
  redoId: string;
  stageId: StageId;
  requestedAt: string;
  completedAt: string;
  /** The directory under history/ holding the earlier delivery (stages/NN-<stageId>/ and presentations/NN-<stageId>/). */
  historyDirectory: string;
  /** The delivery record as it was, now under historyDirectory. */
  deliveryPath: string;
  deliveredAt: string | null;
  /** Calls of the redone pass of the stage, and calls of the next stage that never left the engine. */
  supersededCallIds: string[];
  /** The research note version the redo restored, and where the note in effect at the redo was kept. */
  researchNote: { restoredFrom: string; restoredSha256: string; keptAtRedo: string | null };
  /** Research Contract: where the anchor of the earlier delivery was kept (null when there was none). */
  anchorKeptAs: string | null;
}

export async function readRedoHistory(store: FileRunStore): Promise<RedoHistoryLine[]> {
  return (await readRunRecords<RedoHistoryLine>(store, REDO_HISTORY_PATH)).records
    .filter(line => line && typeof line.redoId === "string" && Array.isArray(line.supersededCallIds));
}

/**
 * Call ids that belong to a pass a redo replaced (by redo id). Read once per process and task (the call records ask
 * for it at every step); only the redo writes the record, and it clears what this process holds (forgetSuperseded).
 */
export async function supersededCalls(store: FileRunStore): Promise<Map<string, string>> {
  const runtime = taskRuntime(store.root);
  if (runtime.superseded) return runtime.superseded;
  const superseded = new Map<string, string>();
  for (const line of await readRedoHistory(store)) for (const callId of line.supersededCallIds) superseded.set(callId, line.redoId);
  runtime.superseded = superseded;
  return superseded;
}

/** After a line is appended to run/redo-history.jsonl (redo.ts): the next reader reads it again. */
export function forgetSuperseded(root: string): void { taskRuntime(root).superseded = null; }
