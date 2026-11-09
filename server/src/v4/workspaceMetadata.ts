import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import type { AuthorProfile } from "../types.js";
import { requireSafeSessionId } from "../services/sessionIdentity.js";
import { V4StoreConflictError, V4StoreIntegrityError } from "./sessionStore.js";
import type { V4Session } from "./types.js";

const SCHEMA = "v4-workspace-metadata-v1";
const EVENT_SCHEMA = "v4-workspace-metadata-event-v1";
const MAX_EVENTS = 10_000;
const MAX_EVENT_BYTES = 512 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const AUTHOR_FIELDS = ["id", "name", "affiliation", "address", "email", "orcid", "fund"] as const;
type SessionReader = (id: string) => Promise<V4Session | null>;

export interface V4WorkspaceMetadataItem {
  sessionId: string;
  title: string | null;
  authors: AuthorProfile[];
  archived: boolean;
  updatedAt: number | null;
}
export interface V4WorkspaceMetadataAudit {
  revision: number;
  at: number;
  action: "edit" | "archive" | "restore";
  sessionIds: string[];
  sessionRevisions: Record<string, number>;
}
export interface V4WorkspaceMetadataSnapshot {
  schemaVersion: typeof SCHEMA;
  revision: number;
  items: V4WorkspaceMetadataItem[];
  audit: V4WorkspaceMetadataAudit[];
}
interface MetadataEvent extends V4WorkspaceMetadataAudit { items: V4WorkspaceMetadataItem[] }
interface MetadataRecord {
  schemaVersion: typeof EVENT_SCHEMA;
  revision: number;
  previousSha256: string | null;
  event: MetadataEvent;
  sha256: string;
}

export class V4WorkspaceMetadataNotFoundError extends Error {}
export class V4WorkspaceMetadataInputError extends TypeError {}

function isMissing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }
function digest(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function id(value: unknown): string {
  try {
    const result = requireSafeSessionId(value);
    if (!/^v4-[A-Za-z0-9]/.test(result)) throw new Error();
    return result;
  } catch { throw new V4WorkspaceMetadataInputError("A safe v4-prefixed session id is required."); }
}
function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}
function revision(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new V4WorkspaceMetadataInputError("An exact non-negative workspace expectedRevision is required.");
  return value as number;
}
function hasControlCharacters(value: string, allowWhitespace = false): boolean {
  return [...value].some(character => {
    const code = character.charCodeAt(0);
    return code < 32 && !(allowWhitespace && [9, 10, 13].includes(code));
  });
}
function validAuthors(value: unknown): value is AuthorProfile[] {
  return Array.isArray(value) && value.length <= 50 && new Set(value.map(item => object(item) ? item.id : undefined)).size === value.length
    && value.every(author => object(author) && Object.keys(author).length === AUTHOR_FIELDS.length
      && AUTHOR_FIELDS.every(field => typeof author[field] === "string" && (author[field] as string).length <= (field === "id" ? 160 : 2000)
        && !hasControlCharacters(author[field] as string, true))
      && typeof author.id === "string" && Boolean(author.id.trim()));
}
function validTitle(value: unknown): value is string {
  return typeof value === "string" && Boolean(value.trim()) && value.length <= 500 && !hasControlCharacters(value);
}
function validItem(value: unknown): value is V4WorkspaceMetadataItem {
  if (!object(value) || Object.keys(value).length !== 5 || !exactKeys(value, ["sessionId", "title", "authors", "archived", "updatedAt"])) return false;
  try { id(value.sessionId); } catch { return false; }
  return (value.title === null || validTitle(value.title)) && validAuthors(value.authors) && typeof value.archived === "boolean"
    && (value.updatedAt === null || Number.isSafeInteger(value.updatedAt) && (value.updatedAt as number) >= 0);
}
export function defaultWorkspaceMetadata(sessionId: string): V4WorkspaceMetadataItem {
  return { sessionId: id(sessionId), title: null, authors: [], archived: false, updatedAt: null };
}
function samePath(left: string, right: string): boolean {
  return process.platform === "win32" ? path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase() : path.resolve(left) === path.resolve(right);
}
async function directoryChain(directory: string, create: boolean): Promise<boolean> {
  const resolved = path.resolve(directory);
  const root = path.parse(resolved).root;
  let current = root;
  for (const segment of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      if (!isMissing(error)) throw error;
      if (!create) return false;
      try { await fs.mkdir(current); } catch (mkdirError) { if ((mkdirError as NodeJS.ErrnoException)?.code !== "EEXIST") throw mkdirError; }
      stat = await fs.lstat(current);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await fs.realpath(current), current))
      throw new V4StoreIntegrityError("Workspace metadata directory contains an unsafe path component.");
  }
  return true;
}
async function readRecord(filename: string, remainingBytes: number): Promise<{ record: MetadataRecord; bytes: number }> {
  const before = await fs.lstat(filename);
  if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_EVENT_BYTES || before.size > remainingBytes || !samePath(await fs.realpath(filename), filename))
    throw new V4StoreIntegrityError("Workspace metadata record is unsafe or exceeds its bounded read allowance.");
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size || !opened.isFile())
      throw new V4StoreIntegrityError("Workspace metadata record changed while opening.");
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) throw new V4StoreIntegrityError("Workspace metadata record was truncated while reading.");
      offset += chunk.bytesRead;
    }
    if ((await handle.stat()).size !== before.size) throw new V4StoreIntegrityError("Workspace metadata record length changed while reading.");
    return { record: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as MetadataRecord, bytes: bytes.length };
  } finally { await handle.close(); }
}

/** Separate append-only display metadata. It cannot commit scientific sessions, reset budgets, stop work or delete research. */
export class V4WorkspaceMetadataStore {
  readonly rootPath: string;
  private readonly now: () => number;
  constructor(options: { rootPath: string; now?: () => number }) {
    if (typeof options.rootPath !== "string" || !options.rootPath.trim()) throw new V4WorkspaceMetadataInputError("An explicit workspace metadata root is required.");
    this.rootPath = path.resolve(options.rootPath);
    this.now = options.now ?? Date.now;
  }

  private async journal(): Promise<{ snapshot: V4WorkspaceMetadataSnapshot; sha256: string | null; totalBytes: number }> {
    const snapshot: V4WorkspaceMetadataSnapshot = { schemaVersion: SCHEMA, revision: 0, items: [], audit: [] };
    if (!await directoryChain(this.rootPath, false)) return { snapshot, sha256: null, totalBytes: 0 };
    const names = (await fs.readdir(this.rootPath)).filter(name => !name.startsWith(".pending-"));
    if (names.length > MAX_EVENTS || names.some(name => !/^event-[1-9][0-9]*\.json$/.test(name)))
      throw new V4StoreIntegrityError("Workspace metadata journal has unexpected entries or exceeds its event allowance.");
    names.sort((a, b) => Number(a.slice(6, -5)) - Number(b.slice(6, -5)));
    let previousSha256: string | null = null;
    let remainingBytes = MAX_TOTAL_BYTES;
    const items = new Map<string, V4WorkspaceMetadataItem>();
    for (const [index, name] of names.entries()) {
      const expected = index + 1;
      if (name !== `event-${expected}.json`) throw new V4StoreIntegrityError("Workspace metadata journal has a revision gap.");
      try {
        await directoryChain(this.rootPath, false);
        const loaded = await readRecord(path.join(this.rootPath, name), remainingBytes);
        remainingBytes -= loaded.bytes;
        const record = loaded.record;
        const event = record?.event;
        if (!object(record) || Object.keys(record).length !== 5 || !exactKeys(record, ["schemaVersion", "revision", "previousSha256", "event", "sha256"])
          || record.schemaVersion !== EVENT_SCHEMA || record.revision !== expected || record.previousSha256 !== previousSha256
          || !object(event) || Object.keys(event).length !== 6 || !exactKeys(event, ["revision", "at", "action", "sessionIds", "sessionRevisions", "items"])
          || event.revision !== expected || !Number.isSafeInteger(event.at) || event.at < 0
          || !["edit", "archive", "restore"].includes(event.action) || !Array.isArray(event.items) || !event.items.length || event.items.length > 1000
          || !event.items.every(validItem) || new Set(event.items.map(item => item.sessionId)).size !== event.items.length
          || !object(event.sessionRevisions) || Object.keys(event.sessionRevisions).length !== event.items.length
          || !Array.isArray(event.sessionIds) || JSON.stringify(event.sessionIds) !== JSON.stringify(event.items.map(item => item.sessionId))
          || event.items.some(item => item.updatedAt !== event.at || !Number.isSafeInteger(event.sessionRevisions[item.sessionId]) || event.sessionRevisions[item.sessionId] < 0)
          || record.sha256 !== digest({ schemaVersion: record.schemaVersion, revision: record.revision, previousSha256: record.previousSha256, event }))
          throw new V4StoreIntegrityError("Workspace metadata event failed its schema or hash-chain validation.");
        for (const item of event.items) {
          const before = items.get(item.sessionId) ?? defaultWorkspaceMetadata(item.sessionId);
          if (event.action === "edit" && item.archived !== before.archived
            || event.action !== "edit" && (item.archived !== (event.action === "archive") || item.title !== before.title || JSON.stringify(item.authors) !== JSON.stringify(before.authors)))
            throw new V4StoreIntegrityError("Workspace metadata action does not preserve its declared mutation boundary.");
          items.set(item.sessionId, item);
        }
        if (items.size > 1000) throw new V4StoreIntegrityError("Workspace metadata exceeds its project allowance.");
        const { items: _items, ...audit } = event;
        void _items;
        snapshot.audit.push(audit);
        snapshot.revision = expected;
        previousSha256 = record.sha256;
      } catch (error) {
        if (error instanceof V4StoreIntegrityError) throw error;
        throw new V4StoreIntegrityError("Workspace metadata journal could not be verified; no fallback was inferred.");
      }
    }
    snapshot.items = [...items.values()].sort((a, b) => a.sessionId.localeCompare(b.sessionId));
    return { snapshot, sha256: previousSha256, totalBytes: MAX_TOTAL_BYTES - remainingBytes };
  }

  async read(): Promise<V4WorkspaceMetadataSnapshot> { return (await this.journal()).snapshot; }

  async edit(sessionId: string, input: unknown, readSession: SessionReader): Promise<V4WorkspaceMetadataSnapshot> {
    id(sessionId);
    if (!object(input) || !exactKeys(input, ["expectedRevision", "title", "authors"]) || !("title" in input || "authors" in input)
      || "title" in input && !validTitle(input.title) || "authors" in input && !validAuthors(input.authors))
      throw new V4WorkspaceMetadataInputError("Workspace edits accept a nonempty title of at most 500 characters and/or at most 50 complete author profiles.");
    const expectedRevision = revision(input.expectedRevision);
    return this.mutate(expectedRevision, [sessionId], "edit", readSession, item => ({ ...item,
      ...("title" in input ? { title: input.title as string } : {}), ...("authors" in input ? { authors: structuredClone(input.authors as AuthorProfile[]) } : {}) }));
  }

  async archive(input: unknown, readSession: SessionReader): Promise<V4WorkspaceMetadataSnapshot> {
    if (!object(input) || !exactKeys(input, ["expectedRevision", "sessionIds", "archived"]) || typeof input.archived !== "boolean"
      || !Array.isArray(input.sessionIds) || !input.sessionIds.length || input.sessionIds.length > 1000
      || new Set(input.sessionIds).size !== input.sessionIds.length)
      throw new V4WorkspaceMetadataInputError("Archive requires explicit unique sessionIds (1 to 1000), archived and expectedRevision; it never deletes research.");
    const ids = input.sessionIds.map(id);
    return this.mutate(revision(input.expectedRevision), ids, input.archived ? "archive" : "restore", readSession,
      item => ({ ...item, archived: input.archived as boolean }));
  }

  private async mutate(expectedRevision: number, ids: string[], action: MetadataEvent["action"], readSession: SessionReader,
    transform: (item: V4WorkspaceMetadataItem) => V4WorkspaceMetadataItem): Promise<V4WorkspaceMetadataSnapshot> {
    const current = await this.journal();
    if (current.snapshot.revision !== expectedRevision) throw new V4StoreConflictError("Workspace metadata changed. Refresh before saving; scientific state was not changed.");
    if (expectedRevision >= MAX_EVENTS) throw new V4StoreConflictError("Workspace metadata event allowance is exhausted; research records remain intact.");
    const sessionRevisions: Record<string, number> = {};
    const checkSessions = async (requireSameRevision: boolean): Promise<void> => {
      for (const sessionId of ids) {
        const session = await readSession(sessionId);
        if (!session) throw new V4WorkspaceMetadataNotFoundError("V4 session not found; no workspace metadata was changed.");
        if (action === "archive" && (session.status === "running" || session.activeAttemptId !== null))
          throw new V4StoreConflictError("Pause and finish or explicitly cancel the active request before archiving. Archiving does not stop research.");
        if (requireSameRevision && sessionRevisions[sessionId] !== session.revision)
          throw new V4StoreConflictError("Research changed while preparing workspace metadata. Refresh; no research state was changed.");
        sessionRevisions[sessionId] = session.revision;
      }
    };
    await checkSessions(false);
    const at = this.now();
    if (!Number.isSafeInteger(at) || at < 0) throw new V4WorkspaceMetadataInputError("Invalid workspace clock.");
    const existing = new Map(current.snapshot.items.map(item => [item.sessionId, item]));
    const items = ids.map(sessionId => ({ ...transform(structuredClone(existing.get(sessionId) ?? defaultWorkspaceMetadata(sessionId))), updatedAt: at }));
    if (new Set([...existing.keys(), ...ids]).size > 1000) throw new V4WorkspaceMetadataInputError("Workspace metadata is limited to 1000 projects.");
    const nextRevision = expectedRevision + 1;
    const event: MetadataEvent = { revision: nextRevision, at, action, sessionIds: ids, sessionRevisions, items };
    const unsigned = { schemaVersion: EVENT_SCHEMA, revision: nextRevision, previousSha256: current.sha256, event };
    const bytes = Buffer.from(`${JSON.stringify({ ...unsigned, sha256: digest(unsigned) })}\n`, "utf8");
    if (bytes.length > MAX_EVENT_BYTES) throw new V4WorkspaceMetadataInputError("Workspace metadata edit exceeds its bounded event size.");
    if (current.totalBytes + bytes.length > MAX_TOTAL_BYTES)
      throw new V4StoreConflictError("Workspace metadata journal allowance is exhausted; existing records remain readable and research remains intact.");
    await checkSessions(true);
    await directoryChain(this.rootPath, true);
    const temporary = path.join(this.rootPath, `.pending-${randomUUID()}`);
    const handle = await fs.open(temporary, "wx", 0o600);
    try {
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await directoryChain(this.rootPath, false);
      const stat = await fs.lstat(temporary);
      if (!stat.isFile() || stat.isSymbolicLink() || !samePath(await fs.realpath(temporary), temporary))
        throw new V4StoreIntegrityError("Unsafe unpublished workspace metadata record.");
      await checkSessions(true);
      try { await fs.link(temporary, path.join(this.rootPath, `event-${nextRevision}.json`)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === "EEXIST") throw new V4StoreConflictError("Workspace metadata changed concurrently. Refresh before saving.");
        throw error;
      }
    } finally { await fs.unlink(temporary).catch(() => undefined); }
    return this.read();
  }
}
