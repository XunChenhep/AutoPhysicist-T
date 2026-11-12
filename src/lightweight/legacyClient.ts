// M14a/b storage-only historical source transport. Projection metadata is held in this page,
// never written to the old session. Only confirmed linked-run creation is a write.
import type { ResearchSession } from "../types";
import { withReleaseIdentity } from "../releaseRequest";
import { lightweightClient } from "./client";
import { isLightweightTaskId, type LightweightSession } from "./projection";
import { LIGHTWEIGHT_API, type LightweightLinkPreview } from "./types";
import { WORKFLOW_DEFINITION } from "../../server/src/generated/workflowDefinition.generated";

export interface LegacyStorageLimit { kind: string; path: string; message: string }
export interface LegacyStorageIdentity { rootKey: string; sessionId: string; revision: number; wireSha256: string }
export interface LegacyStorageMetadata extends LegacyStorageIdentity {
  storageReadOnly: true; limits: LegacyStorageLimit[]; originalErrors: string[];
}
export interface LegacyStorageAmbiguity { sessionId: string; rootKeys: string[]; storageReadOnly: true }
export interface LegacyStorageLookupError { sessionId: string; storageReadOnly: true; error: string }
export type LegacyProjectedSession = ResearchSession & { legacyStorage?: LegacyStorageMetadata };
export interface LegacyTaskFacts {
  storageReadOnly: true; source: LegacyStorageIdentity; session: Record<string, unknown> | null;
  limits: LegacyStorageLimit[]; originalErrors: string[];
}
export type LegacyLinkPreview = LightweightLinkPreview & { legacy: LegacyStorageIdentity };
export interface LegacySavedBoundary { stageId: string; label: string; stageNumber: number; available: boolean; reason: string; historicalStatus: string }
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const safe = (value: string) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
const revision = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
function identity(value: unknown): value is LegacyStorageIdentity {
  return object(value) && typeof value.rootKey === "string" && safe(value.rootKey)
    && typeof value.sessionId === "string" && /^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(value.sessionId)
    && revision(value.revision) && sha(value.wireSha256);
}
function limits(value: unknown): value is LegacyStorageLimit[] {
  return Array.isArray(value) && value.every(item => object(item) && [item.kind, item.path, item.message].every(part => typeof part === "string"));
}
const errors = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");
const key = (id: string, value: number) => `${id}@r${value}`;
const held = new Map<string, LegacyStorageMetadata>();
/** A sidebar locator only. It never adopts an export source or certifies old science. */
export function legacyIndexStorageFor(row: unknown): LegacyStorageIdentity | null {
  if (!object(row) || row.legacyIndexStorage === undefined) return null;
  const value = row.legacyIndexStorage;
  if (!identity(value) || Object.keys(value).sort().join(",") !== "revision,rootKey,sessionId,wireSha256"
    || row.id !== value.sessionId || row.revision !== value.revision)
    throw new Error("Historical list source directory has a different or invalid row identity; no source was adopted.");
  return structuredClone(value);
}
/** Captures an optional workspace envelope field without changing the frozen server session type. */
export function rememberLegacyStorageReply(body: unknown, expectedSessionId?: string): void {
  if (!object(body)) return;
  const session = object(body.session) ? body.session : null;
  const ambiguity = body.legacyStorageAmbiguity, lookupError = body.legacyStorageLookupError;
  if (ambiguity !== undefined || lookupError !== undefined) {
    const directory = ambiguity ?? lookupError, name = ambiguity !== undefined ? "ambiguity" : "lookup error";
    if (!object(directory) || typeof directory.sessionId !== "string" || !/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(directory.sessionId)
      || directory.storageReadOnly !== true || (ambiguity !== undefined
        ? !Array.isArray(directory.rootKeys) || directory.rootKeys.length < 2 || !directory.rootKeys.every(root => typeof root === "string" && safe(root)) || new Set(directory.rootKeys).size !== directory.rootKeys.length
        : typeof directory.error !== "string"))
      throw new Error(`Historical storage ${name} has an invalid source directory; no root was adopted.`);
    if ((expectedSessionId !== undefined && directory.sessionId !== expectedSessionId)
      || (body.session !== undefined && body.session !== null && (!session || session.id !== directory.sessionId)))
      throw new Error(`Historical storage ${name} conflicts with the source identity; no root was adopted.`);
    // Current uncertainty invalidates every previously held single-root revision
    // of this ID. Normal science is untouched and no replacement root is selected.
    for (const [entry, value] of held) if (value.sessionId === directory.sessionId) held.delete(entry);
    if (body.legacyStorage !== undefined || (ambiguity !== undefined && lookupError !== undefined))
      throw new Error(`Historical storage ${name} conflicts with the source identity; no root was adopted.`);
    return;
  }
  if (body.legacyStorage === undefined) return;
  const value = body.legacyStorage;
  if (!identity(value) || !object(value) || value.storageReadOnly !== true || !limits(value.limits) || !errors(value.originalErrors)
    || !session || session.id !== value.sessionId || session.revision !== value.revision || (expectedSessionId !== undefined && value.sessionId !== expectedSessionId))
    throw new Error("Historical storage metadata has a different or invalid source identity; nothing was adopted.");
  held.set(key(value.sessionId, value.revision), structuredClone(value as unknown as LegacyStorageMetadata));
}
export function legacyStorageFor(sessionId: string, sourceRevision?: number): LegacyStorageMetadata | null {
  const value = sourceRevision === undefined
    ? [...held.values()].filter(item => item.sessionId === sessionId).sort((a, b) => b.revision - a.revision)[0]
    : held.get(key(sessionId, sourceRevision));
  return value ? structuredClone(value) : null;
}
export function clearLegacyStorage(): void { held.clear(); }
export function attachLegacyStorage(session: ResearchSession): LegacyProjectedSession {
  const value = legacyStorageFor(session.id, session.workflowRevision);
  return value ? { ...session, legacyStorage: value } : session;
}

/** Existence of stored records, not accepted status, makes an old stage a candidate boundary. */
export function savedLegacyBoundaries(session: unknown): LegacySavedBoundary[] {
  if (!object(session) || !object(session.stages)) return [];
  const stages = session.stages;
  const artifacts = Array.isArray(session.artifacts) ? session.artifacts : [];
  const attempts = Array.isArray(session.attempts) ? session.attempts : [];
  return WORKFLOW_DEFINITION.forwardWorkflow.stages.flatMap((stage, index) => {
    const state = stages[stage.id];
    if (!object(state) || (!artifacts.some(item => object(item) && item.stageId === stage.id)
      && !attempts.some(item => object(item) && item.stageId === stage.id) && state.reason == null && state.startedAt == null
      && ["not_started", "pending", undefined].includes(state.status as "not_started" | "pending" | undefined))) return [];
    return [{ stageId: stage.id, label: WORKFLOW_DEFINITION.navigatorStages.find(item => item.id === stage.id)?.label ?? stage.id, stageNumber: index + 1, available: stage.id !== "final_report",
      reason: stage.id === "final_report" ? "No stage follows Final Report; choose an earlier saved boundary." : "A saved historical stage record, not a new-flow acceptance.",
      historicalStatus: typeof state.status === "string" ? state.status : "undetermined" }];
  });
}

export class LegacyLinkedRunCreatedError extends Error {
  constructor(readonly taskId: string, cause: unknown) {
    super(`Linked run ${taskId} was created, but its view could not be opened: ${cause instanceof Error ? cause.message : String(cause)}. Open it from Projects; do not create it again.`);
    this.name = "LegacyLinkedRunCreatedError";
  }
}
export function createLegacyClient(options: { fetch?: Fetch; openTask?: (id: string) => Promise<LightweightSession> } = {}) {
  const fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const openTask = options.openTask ?? (id => lightweightClient.get(id));
  const creating = new Set<string>();
  function sourcePath(source: Pick<LegacyStorageIdentity, "rootKey" | "sessionId">): string {
    if (!safe(source.rootKey) || !/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,123}$/.test(source.sessionId)) throw new Error("An identified historical source is required; no request was sent.");
    return `${LIGHTWEIGHT_API}/legacy/${encodeURIComponent(source.rootKey)}/tasks/${encodeURIComponent(source.sessionId)}`;
  }
  async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const response = await fetchImpl(url, withReleaseIdentity({ cache: "no-store", ...init }));
    const body: unknown = await response.json();
    if (!response.ok) {
      if (init.method === "POST" && url.endsWith("/linked-runs") && object(body) && body.created === true && isLightweightTaskId(body.taskId))
        throw new LegacyLinkedRunCreatedError(body.taskId, typeof body.error === "string" ? body.error : `view read failed (HTTP ${response.status})`);
      throw new Error(object(body) && typeof body.error === "string" ? body.error : `Historical source request failed (HTTP ${response.status}).`);
    }
    return body as T;
  }
  async function roots(signal?: AbortSignal) {
    const body = await request<{ storageReadOnly: true; roots: Array<{ key: string; snapshotSha256: string | null }>; locations: Array<{ rootKey: string; sessionId: string; revisions: number[] }> }>(`${LIGHTWEIGHT_API}/legacy/roots`, { signal });
    if (body.storageReadOnly !== true || !Array.isArray(body.roots) || !Array.isArray(body.locations)
      || body.roots.some(item => !object(item) || typeof item.key !== "string" || !safe(item.key))
      || body.locations.some(item => !object(item) || typeof item.rootKey !== "string" || !body.roots.some(root => root.key === item.rootKey)
        || typeof item.sessionId !== "string" || !Array.isArray(item.revisions) || !item.revisions.every(revision)))
      throw new Error("The historical source index is invalid; no source was guessed.");
    return body;
  }
  async function locate(sessionId: string, sourceRevision: number, signal?: AbortSignal): Promise<Pick<LegacyStorageIdentity, "rootKey" | "sessionId">> {
    if (!revision(sourceRevision)) throw new Error("A saved historical revision is required; no source was guessed.");
    const stored = legacyStorageFor(sessionId, sourceRevision);
    if (stored) return { rootKey: stored.rootKey, sessionId };
    const index = await roots(signal);
    const matches = index.locations.filter(item => item.sessionId === sessionId && item.revisions.includes(sourceRevision));
    if (matches.length !== 1) throw new Error(matches.length ? "This historical revision exists in more than one root; no source was guessed." : "This historical revision is not in the frozen source index.");
    return { rootKey: matches[0].rootKey, sessionId };
  }
  async function facts(source: Pick<LegacyStorageIdentity, "rootKey" | "sessionId">, sourceRevision: number, signal?: AbortSignal): Promise<LegacyTaskFacts> {
    if (!revision(sourceRevision)) throw new Error("A saved historical revision is required; no request was sent.");
    const body = await request<LegacyTaskFacts>(`${sourcePath(source)}/revisions/${sourceRevision}`, { signal });
    if (body.storageReadOnly !== true || !identity(body.source) || body.source.rootKey !== source.rootKey || body.source.sessionId !== source.sessionId || body.source.revision !== sourceRevision
      || !limits(body.limits) || !errors(body.originalErrors) || (body.session !== null && (!object(body.session) || body.session.id !== source.sessionId || body.session.revision !== sourceRevision)))
      throw new Error("The historical storage facts belong to a different or invalid revision; nothing was adopted.");
    return body;
  }
  async function preview(source: Pick<LegacyStorageIdentity, "rootKey" | "sessionId">, sourceRevision: number, boundaryStageId: string, signal?: AbortSignal): Promise<LegacyLinkPreview> {
    if (!revision(sourceRevision)) throw new Error("A saved historical revision is required; no request was sent.");
    const body = await request<{ preview: LegacyLinkPreview }>(`${sourcePath(source)}/linked-runs/preview?revision=${sourceRevision}&boundary=${encodeURIComponent(boundaryStageId)}`, { signal });
    const value = body.preview;
    if (!value || !identity(value.legacy) || value.legacy.rootKey !== source.rootKey || value.legacy.sessionId !== source.sessionId || value.legacy.revision !== sourceRevision
      || value.origin?.taskId !== source.sessionId || value.boundary?.stageId !== boundaryStageId)
      throw new Error("The linked-run preview belongs to a different historical source or boundary; nothing was created.");
    return value;
  }
  async function create(previewValue: LegacyLinkPreview): Promise<LightweightSession> {
    const source = previewValue.legacy;
    if (!identity(source) || previewValue.origin?.taskId !== source.sessionId || !previewValue.boundary?.stageId) throw new Error("A bound historical preview is required; nothing was created.");
    const url = `${sourcePath(source)}/linked-runs`, lock = `${url}@r${source.revision}:${previewValue.boundary.stageId}`;
    if (creating.has(lock)) throw new Error("This linked run already has a creation in flight; no duplicate request was sent.");
    creating.add(lock);
    try {
      const value = await request<{ task?: { taskId?: string } }>(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: source.revision, boundaryStageId: previewValue.boundary.stageId, sourceWireSha256: source.wireSha256 }) });
      const id = value.task?.taskId;
      if (!isLightweightTaskId(id)) throw new Error("The creation reply did not identify a lightweight task; refresh Projects before trying again.");
      try { return await openTask(id); } catch (error) { throw new LegacyLinkedRunCreatedError(id, error); }
    } finally { creating.delete(lock); }
  }
  return { roots, locate, facts, preview, create };
}
export type LegacyClient = ReturnType<typeof createLegacyClient>;
export const legacyClient = createLegacyClient();
