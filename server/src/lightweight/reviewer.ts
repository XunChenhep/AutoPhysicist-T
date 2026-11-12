// The reviewer model (charter 8.1; implementation plan M11a item 4). The run configuration may choose a model for
// the review stages (Derivation Review, Computation Review, Manuscript Review, Journal-Fit Review); when none is
// chosen they use the author model (control.json modelId). The choice lives in service/run-config.json, which the
// service writes (PUT run-config reviewerModelId) and the engine reads before it prepares and before it sends a call
// of a review stage. A chosen model that cannot be used pauses the run (provider_unavailable, charter 7.1); it is never
// replaced by the author model, and a run configuration that cannot be read is a storage failure, never "none chosen".
import type { StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";

export const RUN_CONFIG_PATH = "service/run-config.json";

/** The review stages of charter 8.1: a reviewer model chosen in the run configuration answers their calls. */
export const REVIEW_STAGES: readonly StageId[] = Object.freeze(["derivation_review", "computation_review", "manuscript_review", "journal_fit_review"]);
export const isReviewStage = (stageId: StageId | null | undefined): boolean => Boolean(stageId) && REVIEW_STAGES.includes(stageId!);

/** service/run-config.json: run settings the engine does not keep in control.json. */
export interface ServiceRunConfig { schemaVersion: 1; reviewerModelId: string | null; savedAt: string }

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * The reviewer model chosen for the review stages, or null (none chosen: the author model). Strict: a missing file is none
 * chosen; a file that cannot be read, or that names no valid choice, is a StorageIoError, so a review call is never sent
 * with the author model because the choice could not be read.
 */
export async function readReviewerModel(store: FileRunStore): Promise<string | null> {
  const stored = await store.readOptionalJson<unknown>(RUN_CONFIG_PATH);
  if (stored === null) return null;
  const id = isRecord(stored) && stored.schemaVersion === 1 ? stored.reviewerModelId : undefined;
  if (id === null) return null;
  if (typeof id !== "string" || !id.trim())
    throw new StorageIoError("read", RUN_CONFIG_PATH, new Error(`${RUN_CONFIG_PATH} names no valid reviewer model (reviewerModelId must be a model id or null).`));
  return id.trim();
}

/** Writes the reviewer model choice (null: the author model); the caller serializes writes of the task's service files. */
export async function writeReviewerModel(store: FileRunStore, reviewerModelId: string | null, now: string): Promise<ServiceRunConfig> {
  const config: ServiceRunConfig = { schemaVersion: 1, reviewerModelId: reviewerModelId === null ? null : reviewerModelId.trim(), savedAt: now };
  await store.writeJson(RUN_CONFIG_PATH, config);
  return config;
}
