// Records of a linked run (implementation plan M10a item 5, moved forward from M14; charter 11; file-handoff.md
// section 29). A linked run is a new task created from a saved stage boundary of another lightweight task: the
// stages up to the boundary are exported, byte for byte, into inherited/ of the new task, which is read-only
// afterwards (the store refuses every write there). This module names the paths and reads the records the engine
// needs at run time (which stages are inherited, where their files are); linkedRun.ts builds them.
//
// Inherited stages are never deliveries of the new run: run/state.json keeps them as position.inherited, before the
// stages delivered in this run; their delivery records keep the paths they had in the task that delivered them, and
// inheritedPath maps such a path into inherited/. Nothing here parses or judges scientific content.
import type { MachineState } from "./types.js";
import { isStageId, stageDirectory, stageIndex, type StageId } from "./stages.js";
import { StorageIoError, type FileRunStore } from "./store.js";
import { FILE_ORIGINS, type RegisteredFile } from "./userFiles.js";
import type { HistoricalExecutionEvidence } from "./historicalExecutionEvidence.js";

export const INHERITED_DIRECTORY = "inherited";
export const INHERITANCE_LIST_PATH = `${INHERITED_DIRECTORY}/INHERITANCE.md`;
export const INHERITANCE_RECORD_PATH = `${INHERITED_DIRECTORY}/inheritance.json`;
export const LINEAGE_PATH = `${INHERITED_DIRECTORY}/lineage.json`;
export const MANIFEST_PATH = `${INHERITED_DIRECTORY}/manifest.json`;
/** Where what the origin itself had inherited, other than stages, calls and files, is kept (an origin that is a linked run). */
export const EARLIER_DIRECTORY = `${INHERITED_DIRECTORY}/earlier`;
export const LINK_INTENT_PATH = "run/link-intent.json";
/** The words every inherited judgement carries (charter 11: an inherited judgement is historical, to be re-checked). */
export const HISTORICAL_JUDGEMENT = "historical judgement, to be re-checked";

/** Whether a task path lies in inherited/ (read-only once the linked run exists). */
export const isInheritedPath = (relative: string) => relative === INHERITED_DIRECTORY || relative.startsWith(`${INHERITED_DIRECTORY}/`);

/** A path of the task that delivered an inherited stage, as it lies in inherited/ of the linked run. */
export function inheritedPath(originPath: string): string {
  return isInheritedPath(originPath) ? originPath : `${INHERITED_DIRECTORY}/${originPath}`;
}

/** Mechanical source pins for one storage-only stage, not an execution or acceptance identity. */
export interface StoredLegacyOrigin {
  kind: "legacy_storage";
  stageId: StageId;
  rootKey: string;
  sessionId: string;
  revision: number;
  wireSha256: string;
  snapshotSha256: string | null;
}

/** An inherited stage as inheritance.json records it (paths are paths of this task, inside inherited/). */
export interface InheritedStage {
  stageId: StageId;
  storageOrigin?: StoredLegacyOrigin;
  stageNumber: number;
  label: string;
  /** The task that delivered the stage (the origin, or a task earlier in the lineage). */
  deliveredInTask: string;
  deliveredAt: string | null;
  incomplete: boolean;
  definitionVersion: string | null;
  releaseFingerprint: string | null;
  model: string | null;
  author: string | null;
  paths: { delivery: string | null; body: string | null; researchNote: string | null; issuesAndRevisions: string | null; files: string[]; presentation: string | null };
  /** Local notes of its delivery record (facts the engine wrote), as recorded. */
  localNotes: { kind: string; text: string }[];
  /** Every judgement of the stage (body, issues and revisions, research note) is historical (charter 11). */
  status: typeof HISTORICAL_JUDGEMENT;
}

/** Marker first; absence alone never establishes a storage-only source. Older direct exports
 * remain readable only through their explicit legacy pins. Malformed pins are recorded I/O facts,
 * never a reason to guess from a missing delivery, a path, a matching artifact or scientific text. */
export function validatedStoredOrigin(record: InheritanceRecord, stage: InheritedStage): StoredLegacyOrigin | null {
  const marked = Object.hasOwn(stage, "storageOrigin");
  const candidate: unknown = marked ? stage.storageOrigin : record.legacy?.sessionId === record.origin.taskId
    ? { kind: "legacy_storage", stageId: stage.stageId, rootKey: record.legacy.rootKey, sessionId: record.legacy.sessionId,
      revision: record.legacy.revision, wireSha256: record.legacy.wireSha256, snapshotSha256: record.legacy.snapshotSha256 } : null;
  if (candidate === null && !marked) return null;
  const pins = candidate as Partial<StoredLegacyOrigin> | null;
  const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && !value.includes("\0");
  const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
  if (!pins || typeof pins !== "object" || Array.isArray(pins) || pins.kind !== "legacy_storage" || pins.stageId !== stage.stageId
    || !nonempty(pins.rootKey) || !nonempty(pins.sessionId) || !Number.isSafeInteger(pins.revision) || (pins.revision as number) < 0
    || !digest(pins.wireSha256) || !(pins.snapshotSha256 === null || digest(pins.snapshotSha256)) || stage.paths?.delivery !== null)
    throw new StorageIoError("read", INHERITANCE_RECORD_PATH, new Error(`Historical storage-origin pins for ${stage.stageId} are not a usable stored record.`));
  if (marked && record.legacy?.sessionId === record.origin.taskId
    && (pins.rootKey !== record.legacy.rootKey || pins.sessionId !== record.legacy.sessionId || pins.revision !== record.legacy.revision
      || pins.wireSha256 !== record.legacy.wireSha256 || pins.snapshotSha256 !== record.legacy.snapshotSha256))
    throw new StorageIoError("read", INHERITANCE_RECORD_PATH, new Error(`Historical storage-origin pins for ${stage.stageId} disagree with the explicitly recorded direct source.`));
  return pins as StoredLegacyOrigin;
}

/** A verification inconsistency or an export limit: recorded, shown, never blocking (only a real read failure blocks creation). */
export interface InheritanceLimit {
  kind: "sha_mismatch" | "broken_chain" | "missing_file" | "not_exported" | "origin_state" | "edited_after_delivery" | "records_after_boundary";
  path: string | null;
  detail: string;
}

export interface ConsumptionFigures {
  /** Calls counted toward a request budget; null when historical storage did not establish the sent count. */
  requestsSent: number | null;
  /** Every call record, including calls a redo superseded and calls that never left the engine. */
  callRecords: number;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Historical storage supplied no reliable token accounting; null counts are explicitly unknown. */
  historicalUsageUnknown?: boolean;
  /** Sent calls without usage from the provider; null when even the historical sent count is unknown. */
  callsWithoutUsage: number | null;
  /**
   * M12a part B2 (charter 9.2, 11; decisions D12-D14, D18; budget.ts readUsage): the cost of the sent API calls at the prices declared
   * when the figures were taken, in currency; null: not known (unknown.cost says why). Absent in records written before M12a part B:
   * read as not known (consumptionCost).
   */
  cost?: number | null;
  currency?: string | null;
  /** Sent calls through the manual channel, with no API charge recorded by this application (D12); absent before M12a part B. */
  manualCalls?: number;
  /** Active time in milliseconds (D10); null: not known (unknown.time says why). Absent before M12a part B: read as not known. */
  elapsedMs?: number | null;
  /** Why the cost or the active time is not known (the reasons budget.ts gives); absent before M12a part B. */
  unknown?: { requests?: string[]; cost: string[]; time: string[] };
}

/** A current lightweight task's own usage comes from its actual call records, never from inherited figures. */
export type KnownConsumptionFigures = ConsumptionFigures & { requestsSent: number; callsWithoutUsage: number };

/** M12a part B2: why figures recorded before M12a part B give no cost or active time. */
export const FIGURES_BEFORE_BUDGET = "figures recorded before cost and active time were kept (before M12a)";
/** The cost of figures (null: not known, including figures recorded before M12a part B, which have none). */
export const consumptionCost = (figures: ConsumptionFigures): number | null => figures.cost ?? null;
/** The active time of figures (null: not known, including figures recorded before M12a part B). */
export const consumptionElapsed = (figures: ConsumptionFigures): number | null => figures.elapsedMs ?? null;
/** Historical absence/invalidity is unknown, including older records that saved an invalid scalar. */
export const consumptionRequests = (figures: ConsumptionFigures): number | null => typeof figures.requestsSent === "number" && Number.isSafeInteger(figures.requestsSent) && figures.requestsSent >= 0 ? figures.requestsSent : null;
export const consumptionRequestReasons = (figures: ConsumptionFigures): string[] => consumptionRequests(figures) === null
  ? figures.unknown?.requests?.length ? [...figures.unknown.requests] : ["The recorded request count is absent or is not a non-negative safe integer; saved call records do not establish requests sent."] : [];

/**
 * A linked run created from a task: its hard request budget, the requests it and its own linked runs sent, and what it holds of its
 * origin's budget (M10a review, batch 1). M12a part B2 (decision D18): the same for the cost and the active time (absent in records
 * written before it); used and charged are null when not known: a run whose usage of an item is not known holds a part of it not known.
 */
export interface LinkedRunCharge {
  taskId: string; requestLimit: number | null; requestsSent: number; charged: number;
  costLimit?: number | null; costUsed?: number | null; costCharged?: number | null;
  /**
   * M12a review fix batch 2 (findings 9 and 12): how its cost budget is read in another currency than the prices were declared in when this
   * was made (budget.ts costCurrencyMismatch): costCharged is then null (not known). Absent otherwise.
   */
  costCurrencyMismatch?: string;
  timeLimitMs?: number | null; timeUsedMs?: number | null; timeChargedMs?: number | null;
}

export interface LinkConsumption {
  /**
   * The origin's own calls at creation, with its budget then (M12a part B2: also its cost and time budgets and their writing reserves;
   * absent in records written before it).
   */
  origin: ConsumptionFigures & { taskId: string; requestLimit: number | null; roundCap: number | null; writingReserveRequests: number | null;
    costLimit?: number | null; timeLimitMs?: number | null; writingReserveCost?: number | null; writingReserveTimeMs?: number | null;
    /** M12a review fix batch 2: the currency each cost value of the origin was given in (control.json); absent in records written before it. */
    costCurrency?: string | null; writingReserveCostCurrency?: string | null };
  /** What the origin itself had inherited (its lineage), as its inheritance record gave it; null when it is not a linked run. */
  originInherited: ConsumptionFigures | null;
  /** origin + originInherited: the consumption before this run. */
  cumulative: ConsumptionFigures;
  /**
   * The linked runs already created from the origin when this plan was made, and what each holds of the origin's hard
   * request budget (M10a review, batch 1); absent in records written before it.
   */
  linkedRuns?: LinkedRunCharge[];
}

/** The execution configuration a linked run starts with (service/execution-config.json; executionConfig.ts). */
export interface NewRunExecution { pythonExecutable: string | null; workingDirectory: string; timeoutMs: number; outputBytes: number }

export interface NewRunConfig {
  modelId: string | null; requestLimit: number | null; roundCap: number; writingReserveRequests: number | null; stopAfterStageId: StageId | null; auto: false;
  /**
   * M12a part B2 (decision D18): the new run's cost and time budgets (by default what the origin's budget leaves after its own use and
   * what its linked runs hold; 0 when either is not known) and writing reserves (the origin's). Absent in records written before it.
   */
  costLimit?: number | null; timeLimitMs?: number | null; writingReserveCost?: number | null; writingReserveTimeMs?: number | null;
  /**
   * M12a review fix batch 2 (findings 9 and 12): the currency each cost value is given in, written to the new run's control.json (null: none
   * was declared). Absent in records written before it (read as null).
   */
  costCurrency?: string | null; writingReserveCostCurrency?: string | null;
  /** M12a part B2 (decision D18): how the default cost and time budgets the preview shows were derived, in words. Absent before it. */
  budgetNotes?: string[];
  /**
   * M11a review (chunk 4; charter 8.1, 11): the reviewer model of the review stages (null: the author model), by default the
   * origin's; written to the new task's service/run-config.json. Absent in records written before it.
   */
  reviewerModelId?: string | null;
  /**
   * M11a review (chunk 4): the origin's saved execution configuration, copied to the new task's service/execution-config.json;
   * null when the origin saved none (the detected interpreter and the default limits apply). Absent in records written before it.
   */
  execution?: NewRunExecution | null;
}

/** inherited/inheritance.json (written once at creation, inside the staging directory; never changed). */
export interface InheritanceRecord {
  schemaVersion: 1;
  kind: "autophysicist-lightweight-inheritance";
  taskId: string;
  createdAt: string;
  origin: { taskId: string; flowId: string; createdDefinitionVersion: string | null; machine: MachineState | null; position: { stageId: StageId | null; delivered: StageId[]; inherited: StageId[] } | null; busy: boolean };
  boundary: { stageId: StageId; stageNumber: number; label: string };
  inheritedStages: InheritedStage[];
  /** The research note in effect at the boundary (inside inherited/), or null. */
  researchNoteAtBoundary: string | null;
  /** The origin's anchor research note (inside inherited/) when Research Contract is inherited, or null. */
  anchor: string | null;
  /** The origin's user goal record (inside inherited/), whole. */
  userGoal: string | null;
  /** Records of the origin cut at the boundary: [path inside inherited/, bytes kept, bytes of the origin's file]. */
  records: { path: string; originPath: string; bytes: number; originBytes: number; cut: boolean }[];
  /** What the origin holds after the boundary: listed, not exported. */
  afterBoundary: { stages: StageId[]; calls: number; files: number; records: string[] };
  /** The time from which origin records count as after the boundary (the first call prepared for the next stage), or null. */
  cutoff: string | null;
  limits: InheritanceLimit[];
  consumption: LinkConsumption;
  newRun: NewRunConfig;
  /**
   * The files registered in the origin before the cutoff that were exported (and, for an origin that is a linked run, the
   * ones it had itself inherited so), at their paths in inherited/ (M10a review, batch 2): the linked run's requests offer
   * them as the origin's did (request.ts). Absent in records written before it.
   */
  registeredFiles?: InheritedRegisteredFile[];
  files: number;
  bytes: number;
  /** Storage-only second source, never a recreated legacy execution identity. */
  legacy?: LegacyInheritanceFacts;
  /** Optional original evidence copies, not executions of this task. Absent in earlier linked runs. */
  historicalExecutionEvidence?: HistoricalExecutionEvidence;
}

export interface LegacyInheritanceFacts {
  rootKey: string; sessionId: string; revision: number; wireSha256: string; snapshotSha256: string | null;
  lineage: { sessionId: string; revision: number; wireSha256: string; snapshotSha256: string | null }[];
  promptPaths: string[];
  /** Original stored scalar, when present; never replaced by an inferred count or coerced value. */
  recordedTotalRequests?: unknown;
  artifacts: { id: string; path: string; ownerSessionId: string; recordedCanonicalSha256: string | null; canonicalSha256: string; matches: boolean | null;
    storagePath: string | null; externalFields: { path: string; fieldPath: (string | number)[]; encoding: "utf8" | "json"; rewriteContent: true }[];
    /** Classified copies only: some strings are descriptions or filenames, not executable programs. */
    programCopies?: { path: string; fieldPath: (string | number)[]; encoding: "utf8"; kind: "historical_code_related_string" }[] }[];
}

/** A registered file of the origin as a linked run offers it: its registration, at its path in inherited/. */
export interface InheritedRegisteredFile extends RegisteredFile {
  /** This inherited file holds an externalized historical field; its reconstruction is in the manifest. */
  rewriteContent?: boolean;
  /** Its path in the task that registered it. */
  originPath: string;
  /** The task that registered it (the origin, or a task earlier in the lineage). */
  registeredInTask: string;
}

/** The registered files an inheritance record lists (entries that are not ones this engine wrote are left out). */
export function inheritedRegisteredFilesOf(record: InheritanceRecord | null): InheritedRegisteredFile[] {
  const listed: unknown = record?.registeredFiles;
  if (!Array.isArray(listed)) return [];
  return listed.filter((file): file is InheritedRegisteredFile => Boolean(file) && typeof file === "object" && typeof file.path === "string" && file.path.startsWith(`${INHERITED_DIRECTORY}/`)
    && (FILE_ORIGINS as readonly unknown[]).includes(file.origin) && typeof file.registeredInTask === "string" && typeof file.originPath === "string");
}

/** The inheritance of this task when it is a linked run (inherited/inheritance.json), or null. A record that cannot be read is a storage failure. */
export async function readLinkedRun(store: FileRunStore): Promise<InheritanceRecord | null> {
  const record = await store.readOptionalJson<InheritanceRecord>(INHERITANCE_RECORD_PATH);
  if (record === null) return null;
  if (record.schemaVersion !== 1 || record.kind !== "autophysicist-lightweight-inheritance" || !Array.isArray(record.inheritedStages)
    || !record.inheritedStages.every((stage, index) => isStageId(stage?.stageId) && stageIndex(stage.stageId) === index))
    throw new StorageIoError("read", INHERITANCE_RECORD_PATH, new Error("inherited/inheritance.json is not an inheritance record this engine wrote."));
  return record;
}

/** The registry part's summary of a linked run (charter 5: the registry part is maintained mechanically). */
export function registryLinkedRun(record: InheritanceRecord) {
  return {
    originTaskId: record.origin.taskId, boundaryStageId: record.boundary.stageId, inheritedStages: record.inheritedStages.map(stage => stage.stageId),
    inheritanceList: INHERITANCE_LIST_PATH, inheritanceRecord: INHERITANCE_RECORD_PATH, createdAt: record.createdAt,
    note: `Stages 1-${record.boundary.stageNumber} are inherited from ${record.origin.taskId}: exported into ${INHERITED_DIRECTORY}/ (read-only), not delivered in this run; their judgements are ${HISTORICAL_JUDGEMENT}.`,
  };
}

/** The delivery record path of an inherited stage in this task. */
export const inheritedDeliveryPath = (stageId: StageId) => `${INHERITED_DIRECTORY}/${stageDirectory(stageId)}/delivery.json`;
/** The presentations directory of an inherited stage in this task. */
export const inheritedPresentationDirectory = (stageId: StageId) => `${INHERITED_DIRECTORY}/presentations/${stageDirectory(stageId).slice("stages/".length)}`;
