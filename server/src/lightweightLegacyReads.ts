// M14a fallback belongs to the index route layer, not to the lightweight engine
// and not to a legacy controller. Historical science is returned without repair.
import { readdir } from "node:fs/promises";
import path from "node:path";
import { Router, type Express } from "express";
import { LegacyTaskReader, legacyRootRegistrySha256, type LegacyObject, type LegacyTaskRead } from "./lightweight/legacy/taskReader.js";
import { LegacyBridge, type LegacyBridgeService } from "./lightweight/legacy/bridge.js";
import { createLegacyRouter } from "./lightweight/legacy/http.js";
import { buildLegacyRootIndex, readLegacyRootIndex, writeLegacyRootIndex } from "./lightweight/legacy/rootIndex.js";

/** Checks saved locations, including archived or unreadable projects, without opening or changing them. */
export async function historicalProjectsExist(appDataRoot: string, reader: LegacyTaskReader): Promise<boolean> {
  if ((await readdir(path.join(appDataRoot, "sessions"))).length) return true;
  for (const { key } of reader.roots) {
    for (const directory of ["sessions", "projects/records"]) {
      if ((await reader.listStorageDirectory(key, directory)).length) return true;
    }
  }
  return false;
}

export interface LegacyNormalReads {
  project(id: string): Promise<unknown>;
  session(id: string): Promise<unknown>;
  list?(): Promise<unknown>;
}
const object = (value: unknown): value is LegacyObject => !!value && typeof value === "object" && !Array.isArray(value);
export const LEGACY_FROZEN_NOTICE = "Historical task: read only. Retired recovery actions are not available. Create a linked run from a saved stage boundary to continue research; the historical record stays unchanged.";

export function mountLightweightLegacyHistory(app: Express, flow: { service: LegacyBridgeService } | null, reader: LegacyTaskReader | null, normal: LegacyNormalReads): void {
  if (!flow || !reader) return;
  app.use("/api/v4/lightweight/legacy", createLegacyRouter(new LegacyBridge(reader, flow.service)));
  app.use("/api/v4", createLightweightLegacyReadRouter(reader, normal, flow.service.paths.legacy));
}

export async function prepareLightweightLegacyIndex(flow: { service: { paths: { legacy: string }; serviceErrors: { report(input: { taskId: null; root: null; label: string; error: unknown }): Promise<unknown> } } }, reader: LegacyTaskReader, options: { expectedSha256?: string } = {}): Promise<void> {
  try {
    if (options.expectedSha256 !== undefined) {
      const index = await readLegacyRootIndex(flow.service.paths.legacy, options);
      if (!index) throw new Error("The bound prepared legacy index is missing; no index was rebuilt.");
      const roots = reader.roots.map(root => ({ key: root.key, snapshotSha256: root.snapshotSha256 ?? null })).sort((a, b) => a.key.localeCompare(b.key));
      if (JSON.stringify(index.roots) !== JSON.stringify(roots)) throw new Error("The prepared legacy index does not match the registered root and snapshot pins; no index was rebuilt.");
      if (index.registrySha256 !== legacyRootRegistrySha256(reader.roots)) throw new Error("The prepared legacy index does not match the actual registered root registry; no index was rebuilt.");
      return;
    }
    await writeLegacyRootIndex(flow.service.paths.legacy, await buildLegacyRootIndex(reader), { historicalRoots: reader.roots.map(root => root.path) });
  } catch (error) {
    await flow.service.serviceErrors.report({ taskId: null, root: null, label: "historical read-only index", error });
  }
}

function storageFacts(read: LegacyTaskRead, normalError: string | null, runtimeError: unknown) {
  return { ...read.source, storageReadOnly: true, limits: read.limits, originalErrors: read.originalErrors,
    normalReadError: normalError, originalRuntimeError: typeof runtimeError === "string" ? runtimeError : null };
}
async function stored(reader: LegacyTaskReader, id: string) {
  const matches: LegacyTaskRead[] = [];
  for (const root of reader.roots) {
    const read = await reader.read(root.key, id);
    if (read) matches.push(read);
  }
  return matches;
}

function ambiguousStorage(id: string, matches: LegacyTaskRead[]) {
  return { sessionId: id, rootKeys: matches.map(read => read.source.rootKey), storageReadOnly: true };
}

export function createLightweightLegacyReadRouter(reader: LegacyTaskReader, normal: LegacyNormalReads, indexRoot?: string): Router {
  const router = Router();
  router.get("/sessions", async (_request, response, next) => {
    if (!normal.list || !indexRoot) { next(); return; }
    try {
      let value: unknown = null, normalError: string | null = null;
      try { value = await normal.list(); } catch (error) { normalError = error instanceof Error ? error.message : String(error); }
      const original = object(value) && Array.isArray(value.sessions) ? value : null;
      let index;
      try { index = await readLegacyRootIndex(indexRoot); }
      catch (error) {
        if (!original) throw error;
        const message = error instanceof Error ? error.message : String(error);
        response.setHeader("Cache-Control", "no-store");
        response.json({ ...original, issues: [...(Array.isArray(original.issues) ? original.issues : []),
          { sessionId: "historical-index", code: "integrity_error", message: `The optional historical index could not be read: ${message}. The normal listing is retained; no source was guessed or repaired.` }] });
        return;
      }
      if (!index) { if (original) response.json(original); else next(); return; }
      const sessions: unknown[] = original ? [...original.sessions as unknown[]] : [];
      const ids = new Set(sessions.flatMap(item => object(item) && typeof item.id === "string" ? [item.id] : []));
      const issues: unknown[] = original && Array.isArray(original.issues) ? [...original.issues] : [];
      const indexedCounts = new Map<string, number>();
      for (const item of index.sessions) indexedCounts.set(item.sessionId, (indexedCounts.get(item.sessionId) ?? 0) + 1);
      if (normalError) issues.push({ sessionId: "historical-list", code: "integrity_error", message: `Normal historical listing could not be read: ${normalError}. Storage-index summaries are shown without modifying records.` });
      for (const item of index.sessions) {
        if (ids.has(item.sessionId)) continue;
        if ((indexedCounts.get(item.sessionId) ?? 0) > 1) {
          issues.push({ sessionId: item.sessionId, code: "integrity_error", message: "This identifier exists in multiple registered historical roots; no sidebar source was guessed." });
          ids.add(item.sessionId); continue;
        }
        if (item.archived === true) continue;
        if (!item.summary) { issues.push({ sessionId: item.sessionId, code: "integrity_error", message: "The stored historical record has no complete list summary; its integrity limitations remain in the read-only index." }); continue; }
        // Display-directory identity only. It does not introduce an old protocol
        // into the research engine or adopt a source before the project is read.
        sessions.push({ ...item.summary, legacyIndexStorage: { rootKey: item.rootKey, sessionId: item.sessionId,
          revision: item.revision, wireSha256: item.wireSha256 } });
        ids.add(item.sessionId);
      }
      response.setHeader("Cache-Control", "no-store");
      response.json({ ...(original ?? { schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only" }), sessions, issues });
    } catch (error) { next(error); }
  });
  router.get("/workspace/projects/:id", async (request, response, next) => {
    try {
      const id = String(request.params.id);
      let value: unknown = null, normalError: string | null = null;
      try { value = await normal.project(id); } catch (error) { normalError = error instanceof Error ? error.message : String(error); }
      const original = object(value) ? value : null;
      let matches: LegacyTaskRead[] = [], lookupError: string | null = null;
      try { matches = await stored(reader, id); }
      catch (error) {
        if (!object(original?.session)) throw error;
        lookupError = error instanceof Error ? error.message : String(error);
      }
      const read = matches.length === 1 ? matches[0] : null;
      if (!matches.length && !lookupError) { if (object(value)) response.json(value); else next(); return; }
      const ambiguity = matches.length > 1 ? ambiguousStorage(id, matches) : null;
      if (ambiguity && !object(original?.session)) {
        response.status(409).json({ code: "historical_source_ambiguous", error: "This historical identifier exists in multiple registered roots. No source was guessed; choose an explicit root for a linked run.", legacyStorageAmbiguity: ambiguity });
        return;
      }
      if (!object(original?.session) && !read?.session) {
        response.status(422).json({ error: "The historical session is not readable. Stored integrity limitations are retained; no fresh draft or replacement science was created.",
          legacyStorage: storageFacts(read!, normalError, null) });
        return;
      }
      const oldRuntime = object(original?.runtime) ? original.runtime : {};
      const originalRuntimeError = oldRuntime.error;
      const project = read?.project?.project;
      const originalErrors = [...(read?.originalErrors ?? []), ...(typeof originalRuntimeError === "string" ? [originalRuntimeError] : []),
        ...(lookupError ? [`Historical storage lookup failed: ${lookupError}. No source identity was guessed.`] : [])];
      const runtime = { ...oldRuntime, busy: false, autoResearchEnabled: false,
        externalDataAcquisitionEnabled: oldRuntime.externalDataAcquisitionEnabled ?? true, selectedModelId: oldRuntime.selectedModelId ?? project?.selectedModelId ?? null,
        readOnlyNotice: LEGACY_FROZEN_NOTICE,
        error: originalErrors.length ? `${LEGACY_FROZEN_NOTICE} Stored error: ${originalErrors.join("; ")}` : null,
        automatic: oldRuntime.automatic ?? null, dataReading: oldRuntime.dataReading ?? null, execution: oldRuntime.execution ?? null };
      const conversation = original?.conversation ?? (project ? { sessionId: id, projectRevision: project.revision, messages: project.messages ?? [] } : null);
      response.setHeader("Cache-Control", "no-store");
      const originalFields = { ...original };
      delete originalFields.legacyStorage;
      delete originalFields.legacyStorageAmbiguity;
      delete originalFields.legacyStorageLookupError;
      response.json({ ...originalFields, session: object(original?.session) ? original.session : read?.session, draft: null, conversation, runtime,
        ...(lookupError ? { legacyStorageLookupError: { sessionId: id, storageReadOnly: true, error: lookupError } }
          : ambiguity ? { legacyStorageAmbiguity: ambiguity }
            : { legacyStorage: { ...storageFacts(read!, normalError, originalRuntimeError), fallbackUsed: !object(original?.session) } }) });
    } catch (error) { next(error); }
  });
  router.get("/sessions/:id", async (request, response, next) => {
    try {
      const id = String(request.params.id);
      let value: unknown = null;
      try { value = await normal.session(id); } catch { /* Read the original bytes below, not a migrated session. */ }
      if (object(value)) { response.json(value); return; }
      const matches = await stored(reader, id);
      if (!matches.length) { next(); return; }
      response.setHeader("Cache-Control", "no-store");
      if (matches.length > 1) {
        response.status(409).json({ code: "historical_source_ambiguous", error: "This historical identifier exists in multiple registered roots. No source was guessed; choose an explicit root for a linked run.", legacyStorageAmbiguity: ambiguousStorage(id, matches) });
        return;
      }
      const read = matches[0];
      if (!read.session) response.status(422).json({ error: "The stored historical session is unreadable; its original integrity limitations are retained.", legacyStorage: storageFacts(read, null, null) });
      else response.json(read.session);
    } catch (error) { next(error); }
  });
  return router;
}

/** Explicit additional roots are read-only registry inputs, never inferred from a task path. */
export function legacyRootsFromEnvironment(mainRoot: string, encoded: string | undefined) {
  const extra: unknown = encoded === undefined ? [] : JSON.parse(encoded);
  if (!Array.isArray(extra) || extra.some(item => !object(item) || Object.keys(item).some(key => !["key", "path", "snapshotSha256"].includes(key))
    || typeof item.key !== "string" || typeof item.path !== "string" || (item.snapshotSha256 !== undefined && typeof item.snapshotSha256 !== "string")))
    throw new TypeError("AP_LW_LEGACY_ROOTS must be a JSON array of explicit read-only historical roots.");
  return [{ key: "main", path: mainRoot }, ...extra as Array<{ key: string; path: string; snapshotSha256?: string }>];
}
