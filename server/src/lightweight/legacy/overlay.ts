// Legacy task overlay (implementation plan M5 item 6(b); charter 1.1, 11). With the lightweight flow
// switched on, legacy tasks are read-only: renaming, archiving and author edits of a legacy task are
// written to app-data/lightweight/legacy/overlay.jsonl, never to app-data/v4. The wrapper returned by
// createLegacyMetadataStore is injected into the legacy router in place of the workspace metadata store
// (server/src/index.ts); reads merge the frozen legacy journal with the overlay, so the legacy
// interface shows the new titles and archive states while the legacy files stay byte for byte as they
// were. The legacy store's compare-and-set holds: reading the merged revision, comparing it and
// appending run as one step, after this process's earlier steps and under the overlay's lock file
// (other processes), so of two edits with the same expected revision exactly one succeeds. The
// wrapper is typed structurally: this module imports nothing from server/src/v4.
import path from "node:path";
import { FileRunStore, TaskBusyError, type StoreOptions } from "../store.js";

export const OVERLAY_FILE = "overlay.jsonl";
// A legacy session id as the legacy stores accept it (requireSafeSessionId plus the v4- prefix): at most
// 128 characters, so an id the legacy session store would refuse is refused here before any read.
const SESSION_ID = /^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,124}$/;
const AUTHOR_FIELDS = ["id", "name", "affiliation", "address", "email", "orcid", "fund"] as const;

/** An author profile as the legacy metadata keeps it (the fields of the author settings, all text). */
export interface LegacyAuthor { id: string; name: string; affiliation: string; address: string; email: string; orcid: string; fund: string }

/** One line of overlay.jsonl. */
export interface OverlayEntry {
  schemaVersion: 1;
  at: number;
  action: "edit" | "archive" | "restore";
  sessionIds: string[];
  title?: string;
  authors?: LegacyAuthor[];
}

/** The legacy metadata item shape (the legacy journal's items; the overlay applies its fields on top). */
export interface LegacyMetadataItem { sessionId: string; title: string | null; authors: LegacyAuthor[]; archived: boolean; updatedAt: number | null }
export interface LegacyMetadataSnapshot { schemaVersion: string; revision: number; items: LegacyMetadataItem[]; audit: unknown[] }

/** The part of the legacy metadata store that the wrapper reads (the frozen journal). */
export interface LegacyMetadataReader { read(): Promise<LegacyMetadataSnapshot> }
export type SessionReader = (id: string) => Promise<{ status?: unknown; activeAttemptId?: unknown } | null>;
export type DraftReader = (id: string) => Promise<boolean>;

/** Another process holds the overlay's lock file right now (answered as a concurrent change). */
export class OverlayBusyError extends Error {
  constructor() { super("The legacy overlay is being changed by another process."); this.name = "OverlayBusyError"; }
}

/** Errors of the legacy router's own classes, so its error handler answers 400, 404 and 409 as before. */
export interface LegacyErrors { input(message: string): Error; notFound(message: string): Error; conflict(message: string): Error }

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const control = (value: string, whitespace = false) => [...value].some(character => { const code = character.charCodeAt(0); return code < 32 && !(whitespace && [9, 10, 13].includes(code)); });
const validTitle = (value: unknown): value is string => typeof value === "string" && Boolean(value.trim()) && value.length <= 500 && !control(value);
const validAuthors = (value: unknown): value is LegacyAuthor[] => Array.isArray(value) && value.length <= 50
  && new Set(value.map(item => isRecord(item) ? item.id : undefined)).size === value.length
  && value.every(author => isRecord(author) && Object.keys(author).length === AUTHOR_FIELDS.length
    && AUTHOR_FIELDS.every(field => typeof author[field] === "string" && (author[field] as string).length <= (field === "id" ? 160 : 2000) && !control(author[field] as string, true))
    && Boolean((author.id as string).trim()));

/** The overlay file: an append-only journal under app-data/lightweight/legacy. */
export class LegacyOverlay {
  private readonly store: FileRunStore;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(readonly root: string, private readonly options: { clock?: () => number; store?: StoreOptions } = {}) {
    this.store = new FileRunStore(path.resolve(root), options.store);
  }

  now(): number { return this.options.clock?.() ?? Date.now(); }

  /** Entries in order; a line that cannot be parsed (torn by a crash) is skipped. */
  async entries(): Promise<OverlayEntry[]> {
    if (!await this.store.exists(OVERLAY_FILE)) return [];
    const entries: OverlayEntry[] = [];
    for (const line of (await this.store.readText(OVERLAY_FILE)).split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as OverlayEntry;
        if (entry?.schemaVersion === 1 && Array.isArray(entry.sessionIds) && ["edit", "archive", "restore"].includes(entry.action)) entries.push(entry);
      } catch { /* a torn line */ }
    }
    return entries;
  }

  /**
   * Runs one step on the overlay: after every earlier step of this process, and under the overlay's
   * lock file, so a step of another process never interleaves (it is refused with OverlayBusyError).
   */
  private step<T>(action: () => Promise<T>): Promise<T> {
    const next = this.writes.catch(() => undefined).then(async () => {
      let locked;
      try { locked = await this.store.tryWithLock(action); }
      catch (error) { if (error instanceof TaskBusyError) throw new OverlayBusyError(); throw error; }
      if (!locked.acquired) throw new OverlayBusyError();
      return locked.value;
    });
    this.writes = next.catch(() => undefined);
    return next;
  }

  /** Appends one entry (one line; a torn last line is closed first). */
  append(entry: OverlayEntry): Promise<void> { return this.step(() => this.store.appendLine(OVERLAY_FILE, JSON.stringify(entry))); }

  /**
   * Compare-and-append: reads the revision now (the merged one), and appends the entry only when it is
   * the expected one, as one step. false: the revision changed, nothing was appended.
   */
  appendAtRevision(expected: number, revisionNow: () => Promise<number>, entry: OverlayEntry): Promise<boolean> {
    return this.step(async () => {
      if (await revisionNow() !== expected) return false;
      await this.store.appendLine(OVERLAY_FILE, JSON.stringify(entry));
      return true;
    });
  }

  /**
   * Archives legacy tasks from a lightweight batch archive (the legacy Delete All). Each id is checked
   * like the legacy archive does: a legacy session must have no active request. A draft without a
   * session is eligible only when confirmed by the authoritative legacy draft reader.
   * The lightweight batch archive carries no expected revision (its API has none); every id not archived
   * is returned with its reason, so the answer never names an id the overlay did not record. A legacy
   * session that cannot be read (its snapshot fails the integrity check, say) is not archived and is
   * listed with the read error; it never turns the whole batch into an error.
   */
  async archive(sessionIds: string[], readSession: SessionReader, readDraft?: DraftReader): Promise<{ archived: string[]; notArchived: { id: string; reason: string }[] }> {
    const archived: string[] = [], notArchived: { id: string; reason: string }[] = [];
    for (const id of sessionIds) {
      if (!SESSION_ID.test(id)) { notArchived.push({ id, reason: "not a legacy session id" }); continue; }
      let session: Awaited<ReturnType<SessionReader>>;
      try { session = await readSession(id); }
      catch (error) {
        notArchived.push({ id, reason: `the legacy session could not be read (${error instanceof Error ? error.message : String(error)}); it is not archived` });
        continue;
      }
      if (!session) {
        try {
          if (!await readDraft?.(id)) { notArchived.push({ id, reason: "no legacy session with this id or confirmed legacy draft" }); continue; }
        } catch (error) {
          notArchived.push({ id, reason: `the legacy draft could not be read (${error instanceof Error ? error.message : String(error)}); it is not archived` });
          continue;
        }
      }
      if (session && (session.status === "running" || (session.activeAttemptId !== null && session.activeAttemptId !== undefined))) {
        notArchived.push({ id, reason: "the legacy session has an active request; pause and finish or cancel it before archiving" });
        continue;
      }
      archived.push(id);
    }
    if (archived.length) {
      try { await this.append({ schemaVersion: 1, at: this.now(), action: "archive", sessionIds: archived }); }
      catch (error) {
        if (!(error instanceof OverlayBusyError)) throw error;
        // Another process holds the overlay right now: nothing was appended, so nothing is reported as archived.
        return { archived: [], notArchived: [...notArchived, ...archived.map(id => ({ id, reason: "the legacy overlay is being changed by another process; nothing was archived, try again" }))] };
      }
    }
    return { archived, notArchived };
  }
}

/** The frozen journal with the overlay applied (titles, authors and archive state of each entry, in order). */
export async function mergedMetadata(base: LegacyMetadataReader, overlay: LegacyOverlay): Promise<LegacyMetadataSnapshot> {
  const snapshot = await base.read();
  const entries = await overlay.entries();
  const items = new Map(snapshot.items.map(item => [item.sessionId, structuredClone(item)]));
  const audit = [...snapshot.audit];
  for (const [index, entry] of entries.entries()) {
    for (const sessionId of entry.sessionIds) {
      const item = items.get(sessionId) ?? { sessionId, title: null, authors: [], archived: false, updatedAt: null };
      if (entry.action === "edit") {
        if (entry.title !== undefined) item.title = entry.title;
        if (entry.authors !== undefined) item.authors = structuredClone(entry.authors);
      } else item.archived = entry.action === "archive";
      item.updatedAt = entry.at;
      items.set(sessionId, item);
    }
    audit.push({ revision: snapshot.revision + index + 1, at: entry.at, action: entry.action, sessionIds: entry.sessionIds, sessionRevisions: {}, overlay: true });
  }
  return { schemaVersion: snapshot.schemaVersion, revision: snapshot.revision + entries.length, items: [...items.values()].sort((a, b) => a.sessionId.localeCompare(b.sessionId)), audit };
}

/**
 * The metadata store injected into the legacy router while the flag is on: read merges; edit and archive
 * validate like the legacy store (same messages, same error classes through `errors`) and append to the
 * overlay instead of the legacy journal. The expected revision is the merged revision.
 */
export function createLegacyMetadataStore(base: LegacyMetadataReader, overlay: LegacyOverlay, errors: LegacyErrors, readDraft?: DraftReader) {
  const revision = (value: unknown) => {
    if (!Number.isSafeInteger(value) || (value as number) < 0) throw errors.input("An exact non-negative workspace expectedRevision is required.");
    return value as number;
  };
  /** Appends the entry only while the merged revision is the expected one (the legacy store's compare-and-set). */
  const appendChecked = async (expected: number, entry: OverlayEntry) => {
    let appended: boolean;
    try { appended = await overlay.appendAtRevision(expected, async () => (await mergedMetadata(base, overlay)).revision, entry); }
    catch (error) {
      if (error instanceof OverlayBusyError) throw errors.conflict("Workspace metadata changed concurrently. Refresh before saving.");
      throw error;
    }
    if (!appended) throw errors.conflict("Workspace metadata changed. Refresh before saving; scientific state was not changed.");
  };
  const sessionId = (value: unknown) => {
    if (typeof value !== "string" || !SESSION_ID.test(value)) throw errors.input("A safe v4-prefixed session id is required.");
    return value;
  };
  return {
    read: () => mergedMetadata(base, overlay),
    async edit(id: string, input: unknown, readSession: SessionReader) {
      sessionId(id);
      if (!isRecord(input) || Object.keys(input).some(key => !["expectedRevision", "title", "authors"].includes(key)) || !("title" in input || "authors" in input)
        || ("title" in input && !validTitle(input.title)) || ("authors" in input && !validAuthors(input.authors)))
        throw errors.input("Workspace edits accept a nonempty title of at most 500 characters and/or at most 50 complete author profiles.");
      const expected = revision(input.expectedRevision);
      if (!await readSession(id)) throw errors.notFound("V4 session not found; no workspace metadata was changed.");
      await appendChecked(expected, { schemaVersion: 1, at: overlay.now(), action: "edit", sessionIds: [id],
        ...("title" in input ? { title: input.title as string } : {}), ...("authors" in input ? { authors: structuredClone(input.authors as LegacyAuthor[]) } : {}) });
      return mergedMetadata(base, overlay);
    },
    async archive(input: unknown, readSession: SessionReader) {
      if (!isRecord(input) || Object.keys(input).some(key => !["expectedRevision", "sessionIds", "archived"].includes(key)) || typeof input.archived !== "boolean"
        || !Array.isArray(input.sessionIds) || !input.sessionIds.length || input.sessionIds.length > 1000 || new Set(input.sessionIds).size !== input.sessionIds.length)
        throw errors.input("Archive requires explicit unique sessionIds (1 to 1000), archived and expectedRevision; it never deletes research.");
      const ids = input.sessionIds.map(sessionId);
      const expected = revision(input.expectedRevision);
      for (const id of ids) {
        const session = await readSession(id);
        if (!session && !await readDraft?.(id)) throw errors.notFound("V4 session not found; no workspace metadata was changed.");
        if (input.archived && session && (session.status === "running" || (session.activeAttemptId !== null && session.activeAttemptId !== undefined)))
          throw errors.conflict("Pause and finish or explicitly cancel the active request before archiving. Archiving does not stop research.");
      }
      await appendChecked(expected, { schemaVersion: 1, at: overlay.now(), action: input.archived ? "archive" : "restore", sessionIds: ids });
      return mergedMetadata(base, overlay);
    },
  };
}
