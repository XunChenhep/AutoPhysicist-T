// Supplementary rounds (charter 6; implementation plan M3 item 6). run/rounds.json counts, per
// stage, every answer that is a tool round: invalid entries and repeated requests count too, and a
// round is counted once per answer, however many of its entries were rejected. Continuations,
// technical retries, shrink resends and wrap-up requests are never rounds. A round whose rules could
// not be satisfied (local defect) is refunded. The count is persistent: a restart, resume or repeated
// step never counts the same answer again (it is keyed by the call id of the answer).
import type { StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";

export const ROUNDS_PATH = "run/rounds.json";

export interface RoundRecord {
  /** The call whose (spliced) answer was the tool round. */
  callId: string;
  at: string;
  /** Entries in the answer, executable entries, rejected entries. */
  entries: number;
  executable: number;
  rejected: number;
  /** Set when a local defect refunded the round. */
  refunded: { checkId: string; detail: string } | null;
}

/**
 * byStage.<stageId>.answers: the counted pass of the stage. redone (M10a): the answers of passes a user redo
 * replaced, kept by redo id; they no longer count toward the stage's rounds (charter 4: the stage's rounds are
 * counted afresh), and their calls still count as requests.
 */
export interface RoundsFile { schemaVersion: 1; byStage: Partial<Record<StageId, { answers: RoundRecord[]; redone?: { redoId: string; at: string; answers: RoundRecord[] }[] }>> }

function validRounds(value: unknown): value is RoundsFile {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const file = value as RoundsFile;
  if (file.schemaVersion !== 1 || !file.byStage || typeof file.byStage !== "object" || Array.isArray(file.byStage)) return false;
  return Object.values(file.byStage).every(stage => stage && Array.isArray(stage.answers)
    && stage.answers.every(answer => answer && typeof answer.callId === "string" && typeof answer.at === "string"));
}

export const emptyRounds = (): RoundsFile => ({ schemaVersion: 1, byStage: {} });

export async function readRounds(store: FileRunStore): Promise<RoundsFile> {
  const value = await store.readOptionalJson<unknown>(ROUNDS_PATH);
  if (value === null) return emptyRounds();
  if (!validRounds(value)) throw new StorageIoError("read", ROUNDS_PATH, new Error("run/rounds.json is not a valid rounds record."));
  return value;
}

/** Counted rounds of a stage (refunded rounds excluded). */
export function roundsUsed(file: RoundsFile, stageId: StageId): number {
  return (file.byStage[stageId]?.answers ?? []).filter(answer => !answer.refunded).length;
}

export function roundOf(file: RoundsFile, stageId: StageId, callId: string): RoundRecord | null {
  return file.byStage[stageId]?.answers.find(answer => answer.callId === callId) ?? null;
}

/** The tool-round answers of a stage in order (counted and refunded). */
export function stageRounds(file: RoundsFile, stageId: StageId): RoundRecord[] { return [...(file.byStage[stageId]?.answers ?? [])]; }

/** Records one tool-round answer; a second call for the same answer changes nothing. */
export async function recordRound(store: FileRunStore, stageId: StageId, record: RoundRecord): Promise<RoundsFile> {
  const file = await readRounds(store);
  if (roundOf(file, stageId, record.callId)) return file;
  const stage = file.byStage[stageId] ?? { answers: [] };
  const next: RoundsFile = { ...file, byStage: { ...file.byStage, [stageId]: { ...stage, answers: [...stage.answers, record] } } };
  await store.writeJson(ROUNDS_PATH, next);
  return next;
}

/**
 * M10a redo: the stage's counted answers move to its redone list under the redo id, so its rounds are counted
 * afresh. Repeating it for the same redo id changes nothing (the redo's steps are repeated after a crash).
 */
export async function resetStageRoundsForRedo(store: FileRunStore, stageId: StageId, redoId: string, at: string): Promise<void> {
  const file = await readRounds(store);
  const stage = file.byStage[stageId] ?? { answers: [] };
  if ((stage.redone ?? []).some(item => item.redoId === redoId)) return;
  const next: RoundsFile = { ...file, byStage: { ...file.byStage, [stageId]: { answers: [], redone: [...(stage.redone ?? []), { redoId, at, answers: stage.answers }] } } };
  await store.writeJson(ROUNDS_PATH, next);
}
