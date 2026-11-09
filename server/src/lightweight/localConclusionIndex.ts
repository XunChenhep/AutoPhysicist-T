// The records of the local part of the Final Report (implementation plan M13a item 4; design R14, R15; decisions D23, D25):
// final/local-conclusion-<n>.md, one file per version, never overwritten, and final/local-conclusions.jsonl, one line per version (append
// only). Their paths, the line's shape and a pure reader, for the module that writes them (localConclusion.ts, which only the service
// imports) and for the task view (service/tasks.ts). A Final Report delivery is told apart from a later one of the same stage (after a
// redo) as the PDF queue tells deliveries apart (render/queue.ts deliveryIdentity: its time, its calls and its body). Nothing here writes.
import { readRunRecords } from "./events.js";
import type { StageId } from "./stages.js";
import type { FileRunStore } from "./store.js";

/** Where the local part lives (file-handoff.md section 1: the directory final/ is M13a's). A redo never moves it; a linked run never inherits it. */
export const FINAL_DIRECTORY = "final";
export const LOCAL_CONCLUSIONS_INDEX = `${FINAL_DIRECTORY}/local-conclusions.jsonl`;
export const localConclusionPath = (n: number) => `${FINAL_DIRECTORY}/local-conclusion-${n}.md`;
/** The renderer of the Markdown (it is part of the facts' fingerprint, so a new renderer gives one new version). */
export const LOCAL_CONCLUSION_RENDERER = "lightweight-local-conclusion-v1";
/** The stage whose delivery the local part follows. */
export const FINAL_REPORT_STAGE: StageId = "final_report";

/**
 * What made the service generate a version: an operation of the runner, the startup scan, a user edit through the service, the end of
 * a PDF job (onAttemptEnd: a delivery's compile, a retry or a regenerate), or a direct call (the engine layer, tests and cross-version).
 */
export const LOCAL_CONCLUSION_TRIGGERS = ["operation", "startup", "edit", "pdf", "direct"] as const;
export type LocalConclusionTrigger = typeof LOCAL_CONCLUSION_TRIGGERS[number];

/** The Final Report delivery a version belongs to: its delivery time, its calls and its body (inherited: a linked run inherited it). */
export interface FinalReportDelivery { deliveredAt: string; callIds: string[]; bodyPath: string; inherited: boolean }

/** One line of final/local-conclusions.jsonl. generatedAt is the wall clock; nothing of the Markdown depends on it. */
export interface LocalConclusionLine {
  schemaVersion: 1;
  n: number;
  path: string;
  /** sha256 of the Markdown file's bytes. */
  sha256: string;
  /** sha256 of the facts it was made from (canonical JSON; decision D25). */
  factsSha256: string;
  frDelivery: FinalReportDelivery;
  trigger: LocalConclusionTrigger;
  generatedAt: string;
  renderer: string;
  /** The build that wrote it. */
  definitionVersion: string;
  releaseFingerprint: string;
}

/** The identity of a Final Report delivery from its delivery record (null when the record is not one). */
export function finalReportDeliveryOf(record: unknown, inherited: boolean): FinalReportDelivery | null {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const { deliveredAt, callIds, bodyPath } = record as { deliveredAt?: unknown; callIds?: unknown; bodyPath?: unknown };
  if (typeof deliveredAt !== "string" || typeof bodyPath !== "string") return null;
  return { deliveredAt, callIds: Array.isArray(callIds) ? callIds.filter((item): item is string => typeof item === "string") : [], bodyPath, inherited };
}

/** Whether two lines (or a line and the delivery now) name the same Final Report delivery. */
export const sameFinalReportDelivery = (one: FinalReportDelivery, other: FinalReportDelivery) =>
  one.deliveredAt === other.deliveredAt && one.bodyPath === other.bodyPath && one.inherited === other.inherited
    && one.callIds.length === other.callIds.length && one.callIds.every((callId, index) => other.callIds[index] === callId);

const isLine = (value: LocalConclusionLine | null): value is LocalConclusionLine => Boolean(value) && typeof value === "object" && value!.schemaVersion === 1
  && Number.isSafeInteger(value!.n) && value!.n > 0 && typeof value!.path === "string" && typeof value!.factsSha256 === "string"
  && Boolean(value!.frDelivery) && typeof value!.frDelivery.deliveredAt === "string" && Array.isArray(value!.frDelivery.callIds);

/**
 * The lines of final/local-conclusions.jsonl, in order (pure read). A line torn by a crash, or one this module did not write, is left
 * out and counted; a file that cannot be read is the caller's StorageIoError (none yet: no lines).
 */
export async function readLocalConclusionIndex(store: FileRunStore): Promise<{ lines: LocalConclusionLine[]; unreadableLines: number }> {
  const read = await readRunRecords<LocalConclusionLine | null>(store, LOCAL_CONCLUSIONS_INDEX);
  const lines = read.records.filter(isLine);
  return { lines, unreadableLines: read.unreadableLines + read.records.length - lines.length };
}
