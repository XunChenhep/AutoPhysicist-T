// Explicit storage-only legacy bridge. Historical reads never enter the execution service.
import { defaultControl } from "../control.js";
import { LinkReadFailure, previewOf, type LinkCreateOptions } from "../linkedRun.js";
import type { NewRunConfig } from "../linkedRunRecords.js";
import { isStageId, type StageId } from "../stages.js";
import { StorageIoError } from "../store.js";
import { RESCUE_POLICY, RESCUE_POLICY_PATH } from "../technicalRescueRecords.js";
import { createLegacyLinkedRun, LegacySourceInputError, planLegacySource } from "./sourcePlanner.js";
import { LegacyReadIoError, LegacyTaskReader, LegacyUnsafePathError, legacyRootRegistrySha256, type LegacyTaskRead } from "./taskReader.js";

/** The public read-only part of the service; no engine, runner, advance or Auto operation is exposed. */
export interface LegacyBridgeService {
  paths: { tasks: string; legacy?: string };
  tasks: { now(): string; defaultAuthors(): Promise<readonly unknown[]>; view(taskId: string): Promise<unknown> };
}
export class LegacyBridgeError extends Error {
  constructor(readonly status: number, readonly kind: "invalid_input" | "not_found" | "checkpoint_changed" | "storage_io", message: string,
    cause?: unknown, readonly createdTaskId?: string) {
    super(message, cause === undefined ? undefined : { cause }); this.name = "LegacyBridgeError";
  }
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const SHA = /^[a-f0-9]{64}$/;
const ID = /^v4-[A-Za-z0-9][A-Za-z0-9-]*$/;

/** Fresh lightweight defaults, explicitly not inferred from historical budgets, models or policies. */
export function freshLegacyLinkedConfig(now: string): NewRunConfig {
  const control = defaultControl(now);
  return { modelId: control.modelId, requestLimit: control.requestLimit, roundCap: control.roundCap,
    writingReserveRequests: control.writingReserveRequests, stopAfterStageId: control.stopAfterStageId, auto: false,
    costLimit: control.costLimit, timeLimitMs: control.timeLimitMs, writingReserveCost: control.writingReserveCost,
    writingReserveTimeMs: control.writingReserveTimeMs, costCurrency: control.costCurrency, writingReserveCostCurrency: control.writingReserveCostCurrency,
    reviewerModelId: null, execution: null, budgetNotes: ["Fresh lightweight defaults; historical budgets and settings were not imported."] };
}
function revisionOf(value: unknown, optional = false): number | undefined {
  if (value === undefined && optional) return undefined;
  const number = typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(number) || (number as number) < 0) throw new LegacyBridgeError(400, "invalid_input", "A committed historical revision must be a non-negative safe integer.");
  return number as number;
}
function boundaryOf(value: unknown): StageId {
  if (!isStageId(value)) throw new LegacyBridgeError(400, "invalid_input", "Choose a stored stage identifier as the boundary.");
  return value;
}
/** The explicit raw-reader endpoint retains scientific values and errors, but never serializes byte buffers. */
export function legacyReadFacts(read: LegacyTaskRead) {
  const { wireBytes: _wireBytes, project, ...facts } = read;
  void _wireBytes;
  const legacyStorage = { rootKey: read.source.rootKey, sessionId: read.source.sessionId, revision: read.source.revision,
    wireSha256: read.source.wireSha256, storageReadOnly: true as const, limits: read.limits, originalErrors: read.originalErrors };
  if (!project) return { ...facts, legacyStorage, project: null };
  const { wireBytes: _projectBytes, ...projectFacts } = project;
  void _projectBytes;
  return { ...facts, legacyStorage, project: projectFacts };
}

export class LegacyBridge {
  constructor(readonly reader: LegacyTaskReader, readonly service: LegacyBridgeService,
    readonly writer: Omit<LinkCreateOptions, "tasksRoot" | "clock" | "sourcePlan" | "originStore" | "extraFiles"> = {}) {}
  private selection(rootKey: string, sessionId: string): void {
    if (!this.reader.roots.some(root => root.key === rootKey)) throw new LegacyBridgeError(404, "not_found", "No registered historical root with this key.");
    if (!ID.test(sessionId)) throw new LegacyBridgeError(400, "invalid_input", "A historical task identifier must name a plain v4 storage entry.");
  }
  private async checked<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof LegacyBridgeError) throw error;
      if (error instanceof LegacyReadIoError || error instanceof LinkReadFailure || error instanceof StorageIoError)
        throw new LegacyBridgeError(500, "storage_io", error.message, error);
      if (error instanceof Error && typeof (error as NodeJS.ErrnoException).code === "string" && /^E[A-Z]+$/.test((error as NodeJS.ErrnoException).code!))
        throw new LegacyBridgeError(500, "storage_io", error.message, error);
      if (error instanceof LegacyUnsafePathError || error instanceof LegacySourceInputError)
        throw new LegacyBridgeError(400, "invalid_input", error.message, error);
      throw error;
    }
  }
  async roots() {
    return this.checked(async () => ({ storageReadOnly: true as const,
      roots: this.reader.roots.map(root => ({ key: root.key, snapshotSha256: root.snapshotSha256 ?? null })),
      registrySha256: legacyRootRegistrySha256(this.reader.roots), locations: await this.reader.list() }));
  }
  async read(rootKey: string, sessionId: string, revision?: unknown) {
    this.selection(rootKey, sessionId);
    return this.checked(async () => {
      const read = await this.reader.read(rootKey, sessionId, revisionOf(revision, true));
      if (!read) throw new LegacyBridgeError(404, "not_found", "No committed historical task at this registered root.");
      return legacyReadFacts(read);
    });
  }
  async preview(rootKey: string, sessionId: string, revision: unknown, boundary: unknown) {
    this.selection(rootKey, sessionId);
    return this.checked(async () => {
      const now = this.service.tasks.now(), selection = { rootKey, sessionId, revision: revisionOf(revision)!, boundaryStageId: boundaryOf(boundary) };
      const source = await planLegacySource(this.reader, selection, { now, newRun: freshLegacyLinkedConfig(now) });
      return { storageReadOnly: true as const, preview: previewOf(source.plan), limits: source.readLimits, originalErrors: source.originalErrors };
    });
  }
  async create(rootKey: string, sessionId: string, input: unknown) {
    this.selection(rootKey, sessionId);
    if (!object(input) || Object.keys(input).sort().join(",") !== "boundaryStageId,revision,sourceWireSha256"
      || typeof input.sourceWireSha256 !== "string" || !SHA.test(input.sourceWireSha256))
      throw new LegacyBridgeError(400, "invalid_input", "Creation accepts exactly {revision, boundaryStageId, sourceWireSha256} from a read-only preview.");
    return this.checked(async () => {
      const now = this.service.tasks.now(), selection = { rootKey, sessionId, revision: revisionOf(input.revision)!, boundaryStageId: boundaryOf(input.boundaryStageId) };
      const source = await planLegacySource(this.reader, selection, { now, newRun: freshLegacyLinkedConfig(now) });
      if (source.plan.legacy?.wireSha256 !== input.sourceWireSha256)
        throw new LegacyBridgeError(409, "checkpoint_changed", "The selected stored revision differs from the preview; nothing was created. Read a fresh preview.");
      const title = `${source.plan.origin.title ?? sessionId} · linked run after ${source.plan.boundary.label}`.slice(0, 500);
      const extraFiles = [
        { path: RESCUE_POLICY_PATH, content: `${JSON.stringify(RESCUE_POLICY)}\n` },
        { path: "service/metadata.json", content: `${JSON.stringify({ schemaVersion: 1, title, archived: false, revision: 0, updatedAt: now }, null, 2)}\n` },
        { path: "service/authors/authors-0001.json", content: `${JSON.stringify({ schemaVersion: 1, version: 1, savedAt: now,
          source: "defaults_at_creation", authors: await this.service.tasks.defaultAuthors() }, null, 2)}\n` },
      ];
      const created = await createLegacyLinkedRun(source, { ...this.writer, tasksRoot: this.service.paths.tasks, clock: () => new Date(now), extraFiles });
      if ("problems" in created) throw new LegacyBridgeError(400, "invalid_input", "The new linked run's input was refused; nothing was created.");
      // view() is a pure service read. No runner, model request or compile is scheduled here.
      try { return await this.service.tasks.view(created.taskId); }
      catch (error) { throw new LegacyBridgeError(500, "storage_io", `The new linked run ${created.taskId} was created, but its view could not be read. Open that task; do not create it again.`, error, created.taskId); }
    });
  }
}
