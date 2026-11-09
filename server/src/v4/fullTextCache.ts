import path from "node:path";
import { link, lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { acquisitionHash } from "./acquisitionHttp.js";
import { parseAcquisitionArxivId } from "./acquisitionMetadata.js";
import type { SourceAcquisitionReceipt } from "./sourceAcquisition.js";
import type { SourcePackageSeed } from "./sourcePackage.js";

/** An engine dependency, never a field accepted from an authored tool request. */
export interface FullTextCacheOptions { enabled: true; directory: string }
export const FULL_TEXT_CACHE_SCHEMA = "v4-verified-full-text-cache-v1";
export const FULL_TEXT_CACHE_MAX_BYTES = 24 * 1024 * 1024;
export interface FullTextCacheEntry {
  schemaVersion: typeof FULL_TEXT_CACHE_SCHEMA; provider: "arxiv"; resolvedId: string; originalRequestedId: string;
  cachedAt: string; originPlanSha256: string; originSourceScopeSha256: string;
  acquisitionReceipt: SourceAcquisitionReceipt; sourcePackage: Omit<SourcePackageSeed, "acquisitionReceipt">;
  textSha256: string;
}
export type FullTextCacheProvenance = Omit<FullTextCacheEntry, "acquisitionReceipt" | "sourcePackage"> & {
  cacheEntrySha256: string; reusedAt: string; originalAcquisitionSha256: string; sourcePackageSha256: string;
  currentHttpRequests: 0; scientificReadingReused: false;
};
type Validate = (entry: unknown) => asserts entry is FullTextCacheEntry;
export class FullTextCacheIneligibleError extends Error {}
class FullTextCacheIntegrityError extends Error {}
export type FullTextCacheDiagnosticCode = "cache_hit" | "cache_miss" | "cache_written" | "cache_already_present"
  | "cache_ineligible" | "cache_integrity_failed" | "cache_persistence_failed" | "cache_cancelled";
const diagnostic = (code: FullTextCacheDiagnosticCode, notice: string) => `[${code}] ${notice}`;
function failureCode(error: unknown, signal: AbortSignal | undefined, validating: boolean): FullTextCacheDiagnosticCode {
  if (signal?.aborted || error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) return "cache_cancelled";
  if (error instanceof FullTextCacheIneligibleError) return "cache_ineligible";
  if (validating || error instanceof FullTextCacheIntegrityError) return "cache_integrity_failed";
  return "cache_persistence_failed";
}
function failureNotice(code: FullTextCacheDiagnosticCode): string {
  switch (code) {
    case "cache_ineligible": return "Original acquisition does not meet the exact-version successful-source cache eligibility policy; no cached evidence admitted. This is not a filesystem failure.";
    case "cache_integrity_failed": return "Engine cache entry or directory failed integrity validation; no cached evidence admitted. Stored original acquisition facts are unchanged.";
    case "cache_cancelled": return "Optional cache operation was cancelled or reached the original operation deadline; it grants no additional acquisition time or requests.";
    default: return "Optional cache storage I/O failed; original acquisition remains available in this task and evidence admission is unchanged.";
  }
}
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
export const fullTextCacheHash = (value: unknown) => acquisitionHash(canonical(value));
export function fullTextCacheFileName(exactId: string): string {
  let identity: ReturnType<typeof parseAcquisitionArxivId>;
  try { identity = parseAcquisitionArxivId(exactId); }
  catch { throw new FullTextCacheIneligibleError("Cache lookup requires a canonical exact arXiv version."); }
  if (identity.id !== exactId || !identity.version) throw new FullTextCacheIneligibleError("Cache lookup requires an explicit exact arXiv version.");
  return `${acquisitionHash(`arxiv:${identity.id}`)}.json`;
}
async function safeDirectory(directory: string, create: boolean): Promise<string> {
  if (!path.isAbsolute(directory) || path.resolve(directory) === path.parse(directory).root) throw new FullTextCacheIntegrityError("Cache directory must be an explicit non-root engine directory.");
  const target = path.resolve(directory);
  // Validate every existing ancestor before mkdir so a junction cannot redirect cache creation.
  const chain: string[] = [];
  for (let item = target; item !== path.dirname(item); item = path.dirname(item)) chain.unshift(item);
  for (const item of chain) {
    try { const stat = await lstat(item); if (stat.isSymbolicLink() || !stat.isDirectory()) throw new FullTextCacheIntegrityError("Cache directory links are forbidden."); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  if (create) await mkdir(target, { recursive: true });
  const stat = await lstat(target);
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.resolve(await realpath(target)).toLowerCase() !== target.toLowerCase()) throw new FullTextCacheIntegrityError("Cache directory identity changed.");
  return target;
}
export async function readFullTextCache(options: FullTextCacheOptions, exactId: string, validate: Validate,
  signal?: AbortSignal): Promise<{ entry: FullTextCacheEntry | null; diagnostic: string; diagnosticCode: FullTextCacheDiagnosticCode }> {
  let validating = false;
  try {
    if (options.enabled !== true) throw new FullTextCacheIneligibleError("Engine cache is not enabled.");
    signal?.throwIfAborted();
    const fileName = fullTextCacheFileName(exactId);
    const root = await safeDirectory(options.directory, false), file = path.join(root, fileName);
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > FULL_TEXT_CACHE_MAX_BYTES || stat.size < 1) throw new FullTextCacheIntegrityError("Cache entry is not a bounded regular file.");
    if (path.resolve(await realpath(file)).toLowerCase() !== file.toLowerCase()) throw new FullTextCacheIntegrityError("Cache entry path changed.");
    const handle = await open(file, "r");
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size) throw new FullTextCacheIntegrityError("Cache entry changed during open.");
      const raw = Buffer.alloc(stat.size + 1); let total = 0;
      while (total < raw.length) {
        signal?.throwIfAborted();
        const { bytesRead } = await handle.read(raw, total, raw.length - total, total);
        if (!bytesRead) break; total += bytesRead;
      }
      if (total !== stat.size || (await handle.stat()).size !== stat.size) throw new FullTextCacheIntegrityError("Cache entry size changed during read.");
      validating = true;
      const envelope = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(0, total))) as { entry: unknown; sha256: unknown };
      if (Object.keys(envelope).sort().join() !== "entry,sha256" || envelope.sha256 !== fullTextCacheHash(envelope.entry)) throw new Error("Cache entry hash mismatch.");
      validate(envelope.entry);
      if (envelope.entry.resolvedId !== exactId) throw new Error("Cache entry version mismatch.");
      signal?.throwIfAborted();
      validating = false;
      return { entry: envelope.entry, diagnosticCode: "cache_hit", diagnostic: diagnostic("cache_hit", "Verified exact-version original reused from engine cache; zero HTTP requests for this paper; current-task admission and scientific reading are still required.") };
    } finally { await handle.close(); }
  } catch (error) {
    const code = signal?.aborted ? "cache_cancelled" : (error as NodeJS.ErrnoException).code === "ENOENT" ? "cache_miss" : failureCode(error, signal, validating);
    return { entry: null, diagnosticCode: code, diagnostic: diagnostic(code, code === "cache_miss"
      ? "No exact-version engine cache entry; normal bounded acquisition applies."
      : `${failureNotice(code)} Normal bounded acquisition applies only while the original operation remains valid.`) };
  }
}
/** Caller must possess the fresh live-acquisition capability; no import or upload route calls this writer. */
export async function writeFullTextCache(options: FullTextCacheOptions, entry: FullTextCacheEntry, validate: Validate,
  signal?: AbortSignal): Promise<string> {
  let temporary: string | undefined;
  let validating = true;
  try {
    if (options.enabled !== true) throw new FullTextCacheIneligibleError("Engine cache is not enabled.");
    signal?.throwIfAborted(); validate(entry);
    const serialized = JSON.stringify({ entry, sha256: fullTextCacheHash(entry) });
    if (Buffer.byteLength(serialized) > FULL_TEXT_CACHE_MAX_BYTES) throw new FullTextCacheIneligibleError("Cache entry exceeds its original-result ceiling.");
    validating = false;
    const root = await safeDirectory(options.directory, true), file = path.join(root, fullTextCacheFileName(entry.resolvedId));
    // Publish a fully synced inode atomically with link's exclusive destination semantics.
    // A cancelled/partial write never occupies the permanent exact-version filename.
    temporary = path.join(root, `.pending-${randomUUID()}.tmp`);
    const handle = await open(temporary, "wx", 0o600);
    try { signal?.throwIfAborted(); await handle.writeFile(serialized, { encoding: "utf8", signal }); await handle.sync(); }
    finally { await handle.close(); }
    signal?.throwIfAborted(); await link(temporary, file);
    return diagnostic("cache_written", `Verified original retained for explicit future arXiv ${entry.resolvedId} requests; no scientific judgment or reading was cached.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return diagnostic("cache_already_present", "An immutable exact-version cache entry already exists; it was not overwritten.");
    const code = failureCode(error, signal, validating);
    return diagnostic(code, failureNotice(code));
  } finally { if (temporary) await unlink(temporary).catch(() => undefined); }
}
