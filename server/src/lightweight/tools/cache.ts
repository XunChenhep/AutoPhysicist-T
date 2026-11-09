// Shared cache of the source tools (implementation plan M7 item 3; charter 6: "相同的外部检索或获取复用
// 已保存结果"). It lives in app-data/lightweight/cache/, outside every task, and holds complete successful
// responses only: a failed, partial or rate-limited response is never saved here, so it never stands in
// for a later request. An entry is keyed by the normalized request content: the kind of request, the
// provider, the normalized query or identifier, the parameters, the transport (a response of an injected
// test transport never answers a live request) and the cache format version. The entry names when and in
// which task and operation the bytes were obtained, so a reuse says so and is never registered as a
// retrieval of the operation that reused it.
//
// Layout: <root>/<kind>/<key>/entry.json and <root>/<kind>/<key>/<n>.bin. An entry is written in a staging
// directory and renamed into place whole, so a crash leaves only a staging directory, which is ignored and
// removed later. Reading checks every file against the sha256 in entry.json and that the entry holds the
// roles its reader needs (M7 review); an entry that does not match (changed or damaged on disk) is set aside
// and answers nothing, and so is an entry whose bytes its reader cannot use (discard): the request is then
// sent again instead of failing the same way in every task. A file that is only busy or not accessible for
// the moment is a miss that leaves the entry in place, and entries set aside are removed after a week (M7
// review). The cache has no total size bound: each entry is bounded by the download limits, and entries are
// kept (a known limitation, docs/lightweight/runtime-defaults.md section 1).
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

export const SOURCE_CACHE_VERSION = "lw-source-cache-1";
export const CACHE_KINDS = ["search", "acquire"] as const;
export type CacheKind = typeof CACHE_KINDS[number];

export interface CachedFile { role: string; name: string; bytes: number; sha256: string }
export interface CacheEntry {
  schemaVersion: 1;
  version: typeof SOURCE_CACHE_VERSION;
  kind: CacheKind;
  key: string;
  /** The normalized request the key was made from. */
  request: Record<string, unknown>;
  obtainedAt: string;
  taskId: string;
  opId: string;
  transport: "live" | "injected_test";
  /** Facts of the response kept with the bytes (URL finally reached, HTTP status, content type). */
  response: Record<string, unknown>;
  files: CachedFile[];
}
export interface CacheHit { entry: CacheEntry; files: Map<string, Buffer> }

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const STAGING_PREFIX = ".staging-";
const STAGING_MAX_AGE_MS = 24 * 3_600_000;
const UNUSABLE_MARK = ".unusable-";
/** How long an entry set aside is kept for inspection before a later write removes it (by the time in its name). */
const UNUSABLE_MAX_AGE_MS = 7 * 24 * 3_600_000;
/**
 * Read errors that say a file is busy or not accessible right now (another program holds it open, a
 * virus scanner, too many open files), not that the entry is wrong: the read is a miss and the entry is
 * left in place (M7 review: it was set aside for good and downloaded again).
 */
const TRANSIENT_READ_CODES = new Set(["EBUSY", "EPERM", "EACCES", "EMFILE", "ENFILE", "EAGAIN"]);
const transient = (error: unknown) => TRANSIENT_READ_CODES.has((error as NodeJS.ErrnoException)?.code ?? "");

/** Normalized search text: surrounding white space removed and inner runs of white space made one space (case is kept: indices differ). */
export const normalizeQuery = (query: string) => query.trim().replace(/\s+/g, " ");

export interface SourceCacheOptions {
  /** Called before each file of an entry is written and before the entry is renamed into place (tests inject failures and crashes). */
  beforeWrite?: (relative: string) => void | Promise<void>;
}

export class SourceCache {
  constructor(readonly root: string, private readonly options: SourceCacheOptions = {}) {}

  /** The key of a normalized request: its content with the cache format version, hashed. */
  static key(kind: CacheKind, request: Record<string, unknown>): string {
    const ordered = Object.fromEntries(Object.entries(request).sort(([a], [b]) => a.localeCompare(b)));
    return sha256(JSON.stringify({ version: SOURCE_CACHE_VERSION, kind, request: ordered }));
  }

  private directory(kind: CacheKind, key: string): string { return path.join(this.root, kind, key); }

  /**
   * The saved result for a key, or null: none, or one that does not match its record or lacks a role the
   * reader needs (requiredRoles), which is set aside so that the request is sent again.
   */
  async read(kind: CacheKind, key: string, requiredRoles: readonly string[] = []): Promise<CacheHit | null> {
    const directory = this.directory(kind, key);
    // A file of the entry: its bytes, "busy" when it is busy or not accessible right now (a miss that leaves the
    // entry in place), "absent" when it does not exist; any other failure is thrown (the entry is set aside).
    const readEntryFile = async (name: string): Promise<Buffer | "busy" | "absent"> => {
      try { return await fs.readFile(path.join(directory, name)); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
        if (transient(error)) return "busy";
        throw error;
      }
    };
    let entry: CacheEntry;
    const files = new Map<string, Buffer>();
    try {
      const record = await readEntryFile("entry.json");
      if (record === "absent" || record === "busy") return null;
      entry = JSON.parse(record.toString("utf8")) as CacheEntry;
      if (!entry || typeof entry !== "object" || entry.schemaVersion !== 1 || entry.version !== SOURCE_CACHE_VERSION || entry.kind !== kind || entry.key !== key || !Array.isArray(entry.files)
        || typeof entry.obtainedAt !== "string" || typeof entry.taskId !== "string" || typeof entry.opId !== "string" || !entry.response || typeof entry.response !== "object") throw new Error("not a cache entry of this key");
      for (const file of entry.files) {
        if (!file || typeof file.role !== "string" || typeof file.name !== "string" || !/^\d{3}\.bin$/.test(file.name) || files.has(file.role)) throw new Error("unexpected file record");
        const bytes = await readEntryFile(file.name);
        if (bytes === "busy") return null;
        if (bytes === "absent") throw new Error(`${file.name} is missing`);
        if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) throw new Error(`${file.name} does not match its record`);
        files.set(file.role, bytes);
      }
      if (requiredRoles.some(role => !files.has(role))) throw new Error("a file the reader needs is missing");
    } catch {
      await this.setAside(directory);
      return null;
    }
    return { entry, files };
  }

  /**
   * Saves a complete successful result. Returns null when saved (or when an equal entry is already there),
   * else why it was not saved: a failure to save never changes the operation's result.
   */
  async write(entry: Omit<CacheEntry, "schemaVersion" | "version" | "files">, files: readonly { role: string; bytes: Buffer }[]): Promise<string | null> {
    const kindDirectory = path.join(this.root, entry.kind);
    const staging = path.join(kindDirectory, `${STAGING_PREFIX}${randomUUID()}`);
    try {
      await fs.mkdir(staging, { recursive: true });
      await this.sweepLeftovers(kindDirectory);
      const saved: CachedFile[] = [];
      for (const [index, file] of files.entries()) {
        const name = `${String(index + 1).padStart(3, "0")}.bin`;
        await this.options.beforeWrite?.(`${entry.kind}/${entry.key}/${name}`);
        await fs.writeFile(path.join(staging, name), file.bytes);
        saved.push({ role: file.role, name, bytes: file.bytes.length, sha256: sha256(file.bytes) });
      }
      const record: CacheEntry = { schemaVersion: 1, version: SOURCE_CACHE_VERSION, ...entry, files: saved };
      await fs.writeFile(path.join(staging, "entry.json"), `${JSON.stringify(record, null, 2)}\n`);
      await this.options.beforeWrite?.(`${entry.kind}/${entry.key}`);
      try { await fs.rename(staging, this.directory(entry.kind, entry.key)); }
      catch (error) {
        // Another operation saved the same key meanwhile: that entry is kept (anything else is a failure to save).
        const saved = await fs.access(path.join(this.directory(entry.kind, entry.key), "entry.json")).then(() => true, () => false);
        if (!saved) throw error;
        await fs.rm(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => undefined);
      }
      return null;
    } catch (error) {
      await fs.rm(staging, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => undefined);
      return `the result could not be saved to the shared cache (${error instanceof Error ? error.message : String(error)}); a later identical request will be sent again`;
    }
  }

  /**
   * Sets aside an entry whose bytes the reader could not use (they no longer read as the result they were saved
   * as): it answers nothing more, and the next identical request is sent and saved again (M7 review).
   */
  async discard(kind: CacheKind, key: string): Promise<void> { await this.setAside(this.directory(kind, key)); }

  /**
   * An entry that does not match its record is renamed aside (kept for inspection for a week, then removed by a
   * later write; sweepLeftovers) so that it answers nothing and a new result can take its key.
   */
  private async setAside(directory: string): Promise<void> {
    await fs.rename(directory, `${directory}${UNUSABLE_MARK}${Date.now()}`).catch(() => undefined);
  }

  /**
   * What earlier writes and reads left behind is removed: staging directories of a stopped process older than a
   * day (by their time on disk; a younger one may belong to a write in progress), and entries set aside more than
   * a week ago (by the time in their name: a rename keeps the directory's own time, which is when it was saved).
   */
  private async sweepLeftovers(kindDirectory: string): Promise<void> {
    const names = await fs.readdir(kindDirectory).catch(() => [] as string[]);
    for (const name of names) {
      const full = path.join(kindDirectory, name);
      if (name.startsWith(STAGING_PREFIX)) {
        const stat = await fs.stat(full).catch(() => null);
        if (stat && Date.now() - stat.mtimeMs > STAGING_MAX_AGE_MS) await fs.rm(full, { recursive: true, force: true }).catch(() => undefined);
        continue;
      }
      const setAsideAt = /\.unusable-(\d{1,15})$/.exec(name);
      if (setAsideAt && Date.now() - Number(setAsideAt[1]) > UNUSABLE_MAX_AGE_MS) await fs.rm(full, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
