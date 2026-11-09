// File store for one lightweight task directory. Ported from the v5 FileRunStore
// (atomic replace, bounded Windows sharing-violation retry, link/junction escape check,
// cross-process lock with dead-owner recovery); validateState is rewritten for the
// lightweight state model in state.ts. Rewritten against v5: the lock file appears with its
// owner record already complete (hard link of a synced temporary file), an unreadable lock
// older than a threshold is recovered, releasing a lock retries Windows sharing violations
// and never replaces the result of the action, and an appended record never continues a
// torn last line.
import { createHash, randomUUID } from "node:crypto";
import fsCallbacks, { promises as fs, type BigIntStats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { CALL_ID_PATTERN, validateRunState } from "./state.js";
import type { RunState } from "./types.js";

export type StoreMutation = "write" | "append" | "unlock";
export interface StoreOptions {
  /** Called before every mutation reaches its final path (tests inject failures and crashes here). */
  beforeWrite?: (relativePath: string, mutation: StoreMutation) => void | Promise<void>;
  /** Lock owner identity; defaults to this process. */
  lockOwnerPid?: number;
  isProcessAlive?: (pid: number) => boolean;
  /** Age after which a lock file whose owner record cannot be read is treated as left by a dead process (default 30 s). */
  unreadableLockStaleMs?: number;
}

/** Any failure to read or write task state or delivery files (technical pause storage_io). */
export class StorageIoError extends Error {
  constructor(readonly operation: "read" | "write" | "append" | "list", readonly relativePath: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`Task file ${operation} failed for ${relativePath || "."}: ${reason}`, { cause });
    this.name = "StorageIoError";
  }
  get code(): string | undefined { return (this.cause as NodeJS.ErrnoException | undefined)?.code; }
}

/**
 * M10a part B: inherited/ of a linked run is read-only once the run exists (charter 11; file-handoff.md section 29). Every
 * mutation of this store refuses a path there (writes, appends, moves in or out, directory removal); the directory
 * appears only through publishInherited, the rename of a complete staging directory at creation. Not an I/O failure:
 * no operation of the engine or the service writes there, so a refusal is a defect of the caller.
 */
export const INHERITED_ROOT = "inherited";
export class InheritedReadOnlyError extends Error {
  constructor(readonly relativePath: string) {
    super(`${relativePath} is in ${INHERITED_ROOT}/, which is read-only in a linked run: the inherited files are kept as they were exported; nothing was written.`);
    this.name = "InheritedReadOnlyError";
  }
}
const inInherited = (normalized: string) => normalized.split("/")[0].toLowerCase() === INHERITED_ROOT;

export class TaskBusyError extends Error {
  constructor() { super("Task is busy: another engine owns the task lock, or its ownership is unknown."); this.name = "TaskBusyError"; }
}

interface LockOwner { pid: number; nonce: string }
const LOCK_NAME = ".engine-lock";
const LOCK_PREFIX = ".engine-lock";
const UNREADABLE_LOCK_STALE_MS = 30_000;
/** Lock nonces this process holds right now; a lock naming this process with another nonce is left over. */
const heldLockNonces = new Set<string>();
const LINK_UNSUPPORTED = ["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV", "EINVAL"];
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
/** The text writeJson writes for a value (M12a review, finding 22: the receipt of a program run names the sha256 of its record's bytes). */
export const jsonFileText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
/** Producer-only staging: never part of the call artifact namespace inspected at a request boundary. */
export const CALL_ARTIFACT_STAGING_ROOT = "run/call-artifact-staging";
const isExisting = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "EEXIST";
const WINDOWS_RENAME_RETRY_DELAYS_MS = [10, 20, 40, 80, 160, 320, 320] as const;
// Atomic replacement alone uses phase-diverse waits against short periodic readers.
// Keep eight attempts and the same 950 ms maximum cumulative wait; a lasting lock still fails.
const WINDOWS_ATOMIC_REPLACEMENT_RETRY_DELAYS_MS = [11, 23, 47, 83, 157, 313, 316] as const;
// The scoped preparation publisher owns its schedule; existing replacement/shared consumers are unchanged.
const CALL_ARTIFACT_REPLACEMENT_RETRY_DELAYS_MS = [11, 23, 47, 83, 157, 313, 316] as const;
const windowsSharingViolation = (error: unknown): boolean => process.platform === "win32"
  && ["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException)?.code ?? "");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const APPEND_CHANGED = "The append-only file changed while it was appended; the append is reported failed, and its bytes stay in the file that was opened.";
// writeText's rename (post-M8 sweep, M7-13; replaceAtomically and verifyReplaced).
const TEMPORARY_REPLACED = "The temporary file changed after it was written; nothing was replaced.";
const REPLACED_BY_ANOTHER = "After the replacement the task path names another file than the one written, or none, so the new content may not be in the task. The write is reported failed, and the file now at the path is left as it is.";
const notConfirmedAfterReplacement = (reason: string) => `The task path could not be confirmed after the replacement (${reason.replace(/\.+$/, "")}); the new content may lie where the path pointed at the rename, outside the task. The write is reported failed, and nothing more is done through that path.`;
/** A file's identity: device and file id (bigint, as NTFS gives file ids beyond 2^53). */
type FileIdentity = Pick<BigIntStats, "dev" | "ino">;
const sameFile = (one: FileIdentity, other: FileIdentity) => one.dev === other.dev && one.ino === other.ino;
const sameCallArtifactFile = (one: BigIntStats, other: BigIntStats) => sameFile(one, other)
  && one.nlink === other.nlink && one.size === other.size && one.mtimeNs === other.mtimeNs && one.ctimeNs === other.ctimeNs;

/**
 * All fresh native lstat operations of one inspect. Outcomes remain in component order;
 * a sync throw or an asynchronous error never aborts dispatch of the other components.
 * Only Promise/resource orchestration changes: no path facts survive this invocation.
 */
function lstatBatch(components: readonly string[]): Promise<PromiseSettledResult<BigIntStats>[]> {
  return new Promise(resolve => {
    const outcomes = new Array<PromiseSettledResult<BigIntStats>>(components.length);
    const completed = new Uint8Array(components.length);
    let remaining = components.length;
    if (!remaining) { resolve(outcomes); return; }
    const finish = (index: number, outcome: PromiseSettledResult<BigIntStats>) => {
      // Native lstat calls back once. Match Promise's first-settlement behavior if a caller
      // supplies a callback seam that completes then throws or calls back again.
      if (completed[index]) return;
      completed[index] = 1;
      outcomes[index] = outcome;
      if (--remaining === 0) resolve(outcomes);
    };
    for (const [index, component] of components.entries()) {
      try {
        fsCallbacks.lstat(component, { bigint: true }, (error, value) => {
          finish(index, error ? { status: "rejected", reason: error } : { status: "fulfilled", value });
        });
      } catch (error) { finish(index, { status: "rejected", reason: error }); }
    }
  });
}

/**
 * Opens a file, retrying a Windows sharing violation (another program, such as a virus scanner or an indexer,
 * holding the file for a moment) with the delays of an atomic replacement; nothing is written before the open
 * succeeds, so a retry never writes anything twice. Any other failure, or a violation that lasts, is thrown.
 * `recheck` (the path check) runs after each wait, before the next open, so a retry follows its check as closely
 * as the first open does (post-M8 review, second block: the waits, about 1 s in all, had no check between them).
 */
async function openRetryingSharingViolations(target: string, flags: string, recheck: () => Promise<unknown>): Promise<FileHandle> {
  for (let attempt = 0; ; attempt++) {
    try { return await fs.open(target, flags); }
    catch (error) {
      if (!windowsSharingViolation(error) || attempt >= WINDOWS_RENAME_RETRY_DELAYS_MS.length) throw error;
      await pause(WINDOWS_RENAME_RETRY_DELAYS_MS[attempt]);
      await recheck();
    }
  }
}

/**
 * A task-relative path with forward slashes, or an Error for a path this store never uses: absolute,
 * with an empty, "." or ".." segment, a character Windows does not allow, a trailing dot or space,
 * or a reserved device name. Malformed paths are programming errors (plain Error), never I/O.
 */
export function normalizeTaskPath(relative: string, allowRoot = false): string {
  if (typeof relative !== "string" || relative.includes("\0") || path.win32.isAbsolute(relative) || path.posix.isAbsolute(relative)) throw new Error("Path must be relative to the task root.");
  const normalized = relative.replaceAll("\\", "/");
  if (allowRoot && normalized === "") return "";
  const pieces = normalized.split("/");
  if (pieces.some(piece => !piece || piece === "." || piece === ".." || /[<>:"|?*]/.test(piece) || /[. ]$/.test(piece) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(piece))) throw new Error("Invalid task-relative path.");
  return pieces.join("/");
}

/** Result of a locked action; lockNotes describe lock files that were recovered or could not be removed. */
export type LockedResult<T> = { acquired: true; value: T; lockNotes: string[] } | { acquired: false };

function defaultIsAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}

function parseOwner(raw: string): LockOwner | null {
  try {
    const value = JSON.parse(raw) as LockOwner;
    return Number.isSafeInteger(value.pid) && value.pid > 0 && /^[a-f0-9-]{36}$/i.test(value.nonce) ? value : null;
  } catch { return null; }
}

const LEXICAL_PLAN_LIMIT = 256;
const LEXICAL_PLAN_MAX_UNITS = 16_384;
interface LexicalRootPrefix { root: string; parts: readonly string[]; components: readonly string[] }
interface LexicalPathPlan { parts: readonly string[]; components: readonly string[] }
/** One operation's immutable lexical strings/indices only; never contains filesystem observations. */
interface CallArtifactLexicalPlan {
  readonly root: string;
  readonly relatives: readonly string[];
  readonly parentRelatives: readonly string[];
  readonly components: readonly string[];
  readonly directories: readonly { readonly resolved: string; readonly index: number }[];
  readonly leaves: readonly { readonly resolved: string; readonly index: number }[];
}
function lexicalRootPrefix(root: string): Readonly<LexicalRootPrefix> {
  const filesystemRoot = path.parse(root).root;
  const parts = path.relative(filesystemRoot, root).split(path.sep).filter(Boolean);
  const components = [filesystemRoot];
  for (const part of parts) components.push(path.join(components[components.length - 1], part));
  return Object.freeze({ root, parts: Object.freeze(parts), components: Object.freeze(components) });
}

export class FileRunStore {
  readonly root: string;
  private readonly options: StoreOptions;
  private readonly rootPrefix: Readonly<LexicalRootPrefix>;
  private planRoot: string;
  private readonly pathPlans = new Map<string, Readonly<LexicalPathPlan>>();

  constructor(root: string, options: StoreOptions = {}) {
    this.root = path.resolve(root);
    this.options = options;
    this.rootPrefix = lexicalRootPrefix(this.root);
    this.planRoot = this.root;
  }

  private relative(relative: string, allowRoot = false): string { return normalizeTaskPath(relative, allowRoot); }

  /**
   * What a task path is on disk: missing, a file, a directory, another kind of entry, or blocked (a
   * parent component exists and is not a directory). Links and junctions are refused as everywhere
   * in this store; any I/O failure is a StorageIoError.
   */
  async pathKind(relative: string): Promise<"missing" | "file" | "directory" | "other" | "blocked"> {
    const normalized = this.relative(relative);
    try {
      await this.safePath("", true);
      const parts = normalized.split("/");
      let current = this.root;
      for (const [index, part] of parts.entries()) {
        current = path.join(current, part);
        let info;
        try { info = await fs.lstat(current); }
        catch (error) { if (isMissing(error)) return "missing"; throw error; }
        if (info.isSymbolicLink()) throw new Error("Symbolic links and junctions are not allowed in task paths.");
        if (index < parts.length - 1) { if (!info.isDirectory()) return "blocked"; continue; }
        return info.isFile() ? "file" : info.isDirectory() ? "directory" : "other";
      }
      return "missing";
    } catch (error) { throw new StorageIoError("read", normalized, error); }
  }

  /** Resolves a task path; every existing component (and the root's ancestors) must be a real directory, never a link or junction. */
  private async safePath(relative: string, allowRoot = false): Promise<string> {
    return (await this.inspect([relative], allowRoot))[0].resolved;
  }

  /**
   * Resolves task paths and checks them as safePath does: every existing component (and the root's
   * ancestors) must be a real directory, never a link or junction; a missing component is allowed (a
   * file or directory still to be created). The components of all the paths are examined together, one
   * lstat per distinct component (instead of one round trip per component and path), and each path is
   * then judged in order from the filesystem root, the paths in the order given, so the error is the
   * one of the first offending component, exactly as when they are examined one after another. Returns
   * each resolved path with the lstat outcome of its last component (used, not repeated, by callers; with
   * bigint device and file ids, which NTFS gives beyond 2^53, so that an opened file can be compared with it).
   */
  private async inspect(relatives: readonly string[], allowRoot = false): Promise<{ resolved: string; leaf: PromiseSettledResult<BigIntStats> }[]> {
    const prefix = this.rootPrefix.root === this.root ? this.rootPrefix : lexicalRootPrefix(this.root);
    const rootParts = prefix.parts;
    if (this.planRoot !== this.root) { this.pathPlans.clear(); this.planRoot = this.root; }
    const plans = relatives.map(relative => {
      // Validate each current argument before any hit: this map holds lexical strings only.
      const normalized = this.relative(relative, allowRoot);
      const cached = this.pathPlans.get(normalized);
      if (cached) return cached;
      const relativeParts = normalized ? normalized.split("/") : [];
      const parts = [...rootParts, ...relativeParts];
      const components = [...prefix.components];
      for (const part of relativeParts) components.push(path.join(components[components.length - 1], part));
      const plan = Object.freeze({ parts: Object.freeze(parts), components: Object.freeze(components) });
      const units = normalized.length + parts.reduce((sum, part) => sum + part.length, 0) + components.reduce((sum, component) => sum + component.length, 0);
      if (units <= LEXICAL_PLAN_MAX_UNITS) {
        if (this.pathPlans.size >= LEXICAL_PLAN_LIMIT) {
          const oldest = this.pathPlans.keys().next();
          if (!oldest.done) this.pathPlans.delete(oldest.value);
        }
        this.pathPlans.set(normalized, plan);
      }
      return plan;
    });
    const single = plans.length === 1;
    const distinct = single ? plans[0].components : [...new Set(plans.flatMap(plan => plan.components))];
    const settled = await lstatBatch(distinct);
    const outcomes = single ? null : new Map(distinct.map((component, index) => [component, settled[index]]));
    return plans.map(({ parts, components }) => {
      for (const [index, component] of components.entries()) {
        const outcome = single ? settled[index] : outcomes!.get(component)!;
        if (outcome.status === "rejected") { if (!isMissing(outcome.reason)) throw outcome.reason; continue; }
        if (outcome.value.isSymbolicLink()) throw new Error("Symbolic links and junctions are not allowed in task paths.");
        if ((index < parts.length || index <= rootParts.length) && !outcome.value.isDirectory()) throw new Error("A task path parent is not a directory.");
      }
      const resolved = components[components.length - 1];
      return { resolved, leaf: single ? settled[components.length - 1] : outcomes!.get(resolved)! };
    });
  }

  /**
   * Renames writeText's temporary file over its target. The rename goes by path: Node has no rename by handle
   * (no renameat, no SetFileInformationByHandle), so the instant between the last check and the rename cannot be
   * closed (the window registered in M7, M7-13). Around it (post-M8 sweep, M7-13):
   * - right before each attempt both paths are checked in one examination (as since M2), and the temporary file
   *   must still be the file written through the handle (`written`: device and file id), so a file put at its
   *   name after the write is never renamed into place;
   * - right after the rename, writeText checks the target (verifyReplaced), so a rename that went through a
   *   junction swapped in for its instant is reported failed instead of done.
   * What remains: the rename itself can still go through such a junction. It finds the temporary file only where
   * the task's directory was moved together with it, and moves the bytes there, outside the task; the write is
   * then reported failed. A junction to anywhere else holds no temporary file, so the rename fails (ENOENT) and
   * moves nothing. The threat is that of the other windows described at openForAppend: a process of the same user
   * that can change the task directory.
   */
  private async replaceAtomically(temporary: string, normalized: string, written: FileIdentity): Promise<void> {
    const temporaryRelative = path.relative(this.root, temporary);
    for (let attempt = 0; ; attempt++) {
      // The temporary file and the target share their directory: both are checked in one examination,
      // and the lstat of each last component is the one that examination made.
      const [source, target] = await this.inspect([temporaryRelative, normalized]);
      if (source.leaf.status === "rejected") throw source.leaf.reason;
      if (!source.leaf.value.isFile()) throw new Error("Atomic replacement requires a regular temporary file.");
      if (!sameFile(source.leaf.value, written)) throw new Error(TEMPORARY_REPLACED);
      if (target.leaf.status === "rejected") { if (!isMissing(target.leaf.reason)) throw target.leaf.reason; }
      else if (!target.leaf.value.isFile()) throw new Error("Atomic replacement target is not a regular file.");
      try { await fs.rename(source.resolved, target.resolved); return; }
      catch (error) {
        if (!windowsSharingViolation(error) || attempt >= WINDOWS_ATOMIC_REPLACEMENT_RETRY_DELAYS_MS.length) throw error;
        // A short-lived Windows reader can deny replacement. Keep the old destination and the
        // completed temporary bytes; never unlink the destination to force success.
        await new Promise(resolve => setTimeout(resolve, WINDOWS_ATOMIC_REPLACEMENT_RETRY_DELAYS_MS[attempt]));
      }
    }
  }

  /**
   * The check after writeText's rename (post-M8 sweep, M7-13): the target path, checked as everywhere in this store
   * (a link or junction in it fails the write), must name the file written: the same device and file id, or else,
   * on any file system, a file holding exactly the bytes written, read through a handle whose file is the one the
   * path names (namesOpened). That fallback is what lets the write stand where a rename gives the file a new id (FAT
   * and exFAT derive it from the directory entry); it also lets it stand when another file with the same bytes took
   * the path meanwhile. Otherwise the write fails. Nothing is done through the path to undo the rename, and the file
   * the path names is left as it is, neither removed nor moved aside (post-M8 sweep review): it is not the file
   * written, and it may be a later write of the same path, which must stand, or lie beyond a junction swapped in, where
   * nothing is to be done through that path.
   */
  private async verifyReplaced(normalized: string, written: FileIdentity, content: string | Uint8Array): Promise<void> {
    let target: { resolved: string; leaf: PromiseSettledResult<BigIntStats> };
    try { [target] = await this.inspect([normalized]); }
    catch (error) { throw new Error(notConfirmedAfterReplacement(errorText(error)), { cause: error }); }
    if (target.leaf.status === "rejected") {
      if (isMissing(target.leaf.reason)) throw new Error(REPLACED_BY_ANOTHER);
      throw new Error(notConfirmedAfterReplacement(errorText(target.leaf.reason)), { cause: target.leaf.reason });
    }
    if (!target.leaf.value.isFile()) throw new Error(REPLACED_BY_ANOTHER);
    if (sameFile(target.leaf.value, written)) return;
    if (!await this.holdsExactly(target.resolved, normalized, content)) throw new Error(REPLACED_BY_ANOTHER);
  }

  /** Whether the task file holds exactly these bytes, read through a handle whose file is the one the path names. */
  private async holdsExactly(resolved: string, normalized: string, content: string | Uint8Array): Promise<boolean> {
    const expected = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
    let handle: FileHandle;
    try { handle = await fs.open(resolved, "r"); }
    catch (error) { if (isMissing(error)) return false; throw error; }
    try {
      if (!await this.namesOpened(handle, normalized)) return false;
      if ((await handle.stat()).size !== expected.length) return false;
      return (await handle.readFile()).equals(expected);
    } finally { await handle.close().catch(() => undefined); }
  }

  // Malformed paths are programming errors and throw plain errors; only I/O becomes StorageIoError.
  async readText(relative: string): Promise<string> {
    this.relative(relative);
    try { return await fs.readFile(await this.safePath(relative), "utf8"); }
    catch (error) { throw new StorageIoError("read", relative, error); }
  }

  async readBytes(relative: string): Promise<Buffer> {
    this.relative(relative);
    try { return await fs.readFile(await this.safePath(relative)); }
    catch (error) { throw new StorageIoError("read", relative, error); }
  }

  /** Size in bytes of a regular task file, without reading it (a file listed by path in a request). */
  async fileSize(relative: string): Promise<number> {
    this.relative(relative);
    try {
      const info = await fs.lstat(await this.safePath(relative));
      if (!info.isFile()) throw new Error("Not a regular file.");
      return info.size;
    } catch (error) { throw new StorageIoError("read", relative, error); }
  }

  async readJson<T>(relative: string): Promise<T> {
    const text = await this.readText(relative);
    try { return JSON.parse(text) as T; }
    catch (error) { throw new StorageIoError("read", relative, error); }
  }

  /**
   * null when the file does not exist; any other failure is a storage error. One read (the path checked
   * as for every read): a file that is missing when read is null, as it was when checked before reading.
   */
  async readOptionalJson<T>(relative: string): Promise<T | null> {
    let text: string;
    try { text = await this.readText(relative); }
    catch (error) { if (error instanceof StorageIoError && error.code === "ENOENT") return null; throw error; }
    try { return JSON.parse(text) as T; }
    catch (error) { throw new StorageIoError("read", relative, error); }
  }

  async exists(relative: string): Promise<boolean> {
    this.relative(relative);
    try {
      // The lstat of the last component is the one the path check made.
      const [{ leaf }] = await this.inspect([relative]);
      if (leaf.status === "rejected") throw leaf.reason;
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw new StorageIoError("read", relative, error);
    }
  }

  /**
   * Writes a task file atomically: a temporary file beside it, checked by identity, then renamed into place and checked
   * again (verifyReplaced). Reported done only when, after the rename, the path names the file written or a file with
   * exactly its bytes. Two writes of one path must not overlap (post-M8 sweep review, M7-13): when the later rename lands
   * between the earlier write's rename and its check, the earlier write is reported failed (unless the bytes are the
   * same) and the later write's file stands. The callers that may write one path from two places serialize those writes
   * (updateControl in control.ts, LightweightTasks.exclusive, the engine's lease, writeTimer in service/handoff.ts),
   * except the user-tool route's write_file: user and model write_file operations on one working/ path are not
   * serialized, and an overtaken earlier write is reported failed, truthfully.
   */
  async writeText(relative: string, content: string | Uint8Array): Promise<void> {
    const normalized = this.relative(relative);
    if (normalized.split("/")[0].toLowerCase().startsWith(LOCK_PREFIX)) throw new Error("Engine lock paths are reserved.");
    if (inInherited(normalized)) throw new InheritedReadOnlyError(normalized);
    let temporary: string | undefined;
    try {
      const target = await this.safePath(normalized);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await this.safePath(normalized);
      temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
      const temporaryRelative = path.relative(this.root, temporary);
      const handle = await fs.open(temporary, "wx");
      // Sweep of 2026-09-27: checked as an appended file is (openForAppend), before any byte is written, so a
      // directory replaced by a junction at the open does not receive the content. Post-M8 review, second block:
      // checked again after the write, before the close; when that fails, the bytes are truncated through the
      // handle and nothing is replaced. What remains is described at openForAppend.
      await this.verifyOpened(handle, temporaryRelative, "The temporary file changed while it was opened; nothing was written.");
      let written: FileIdentity;
      try {
        await handle.writeFile(content);
        await handle.sync();
        await this.verifyWritten(handle, temporaryRelative, "The temporary file changed while it was written; its bytes were truncated and nothing was replaced.", () => handle.truncate(0));
        written = await handle.stat({ bigint: true });
      } finally { await handle.close(); }
      await this.options.beforeWrite?.(normalized, "write");
      await this.replaceAtomically(temporary, normalized, written);
      // Renamed: nothing is left under the temporary name, and nothing is removed through that path any more.
      temporary = undefined;
      // Post-M8 sweep, M7-13: the rename is reported done only when the target names the file written.
      await this.verifyReplaced(normalized, written, content);
    } catch (error) {
      throw new StorageIoError("write", normalized, error);
    } finally {
      if (temporary) await fs.unlink(temporary).catch(() => undefined);
    }
  }

  async writeJson(relative: string, value: unknown): Promise<void> { await this.writeText(relative, jsonFileText(value)); }

  /** Exact producer capability, not a replacement for writeText or an allowance for arbitrary call files. */
  private callArtifactPath(relative: string): string {
    const normalized = this.relative(relative), parts = normalized.split("/");
    if (relative !== normalized || parts.length !== 3 || parts[0] !== "calls" || !CALL_ID_PATTERN.test(parts[1])
      || !["request.md", "inputs.json", "meta.json", "records-summary.md"].includes(parts[2])) {
      throw new Error("Call artifact path must be exactly calls/call-<lowercase UUID>/(request.md|inputs.json|meta.json|records-summary.md).");
    }
    return normalized;
  }

  /** A lexical plan never adopts a changed root string. */
  private confirmCallArtifactRoot(root: string): void {
    if (this.root !== root) throw new Error("Call artifact root changed during this operation; publication was not confirmed.");
  }

  /** Pure lexical preparation only. The returned object is local to one write, never a filesystem cache. */
  private callArtifactLexicalPlan(relatives: readonly string[], parentRelatives: readonly string[], root = this.root): Readonly<CallArtifactLexicalPlan> {
    this.confirmCallArtifactRoot(root);
    const prefix = this.rootPrefix.root === root ? this.rootPrefix : lexicalRootPrefix(root);
    const directories = new Set(prefix.components);
    for (const relative of [...parentRelatives, ...relatives]) {
      let cursor = root;
      for (const part of this.relative(relative).split("/").slice(0, -1)) { cursor = path.join(cursor, part); directories.add(cursor); }
    }
    const leaves = relatives.map(relative => path.join(root, ...this.relative(relative).split("/")));
    const components = Object.freeze([...new Set([...directories, ...leaves])]);
    const positions = new Map(components.map((component, index) => [component, index]));
    const plan = Object.freeze({
      root, relatives: Object.freeze([...relatives]), parentRelatives: Object.freeze([...parentRelatives]), components,
      directories: Object.freeze([...directories].map(resolved => Object.freeze({ resolved, index: positions.get(resolved)! }))),
      leaves: Object.freeze(leaves.map(resolved => Object.freeze({ resolved, index: positions.get(resolved)! }))),
    });
    this.confirmCallArtifactRoot(root);
    return plan;
  }

  /**
   * One fresh observation of the required leaves and both ordinary parent chains at ONE guard.
   * Only lexical strings are shared between calls. No outcome or filesystem fact is cached across
   * mkdir/open/write/sync/close/read/rename, either checkRename or a retry. This batch is not an
   * atomic filesystem snapshot; all original FD, baseline and post-operation checks still apply.
   */
  private async inspectCallArtifactPaths(relatives: readonly string[], parentRelatives: readonly string[], allowMissingParents = false,
    prepared?: Readonly<CallArtifactLexicalPlan>):
    Promise<{ paths: { resolved: string; leaf: PromiseSettledResult<BigIntStats> }[]; parents: Map<string, FileIdentity> }> {
    const plan = prepared ?? this.callArtifactLexicalPlan(relatives, parentRelatives);
    this.confirmCallArtifactRoot(plan.root);
    if (relatives.length !== plan.relatives.length || relatives.some((value, index) => value !== plan.relatives[index])
      || parentRelatives.length !== plan.parentRelatives.length || parentRelatives.some((value, index) => value !== plan.parentRelatives[index]))
      throw new Error("Call artifact lexical plan does not match this guard.");
    // The complete SAME component list is dispatched afresh at EVERY guard. No settled outcome is retained in plan.
    const settled = await lstatBatch(plan.components);
    this.confirmCallArtifactRoot(plan.root);
    const parents = new Map<string, FileIdentity>();
    for (const directory of plan.directories) {
      const outcome = settled[directory.index];
      if (outcome.status === "rejected") {
        if (allowMissingParents && isMissing(outcome.reason)) continue;
        throw outcome.reason;
      }
      if (!outcome.value.isDirectory() || outcome.value.isSymbolicLink()) throw new Error("Call artifact parent must be an ordinary directory.");
      parents.set(directory.resolved, { dev: outcome.value.dev, ino: outcome.value.ino });
    }
    const paths = plan.leaves.map(({ resolved, index }) => {
      const leaf = settled[index];
      if (leaf.status === "rejected") { if (!isMissing(leaf.reason)) throw leaf.reason; }
      else if (leaf.value.isSymbolicLink()) throw new Error("Symbolic links and junctions are not allowed in task paths.");
      return { resolved, leaf };
    });
    return { paths, parents };
  }
  /** Parent-only guard after the staging mkdir; still one new native batch on every call. */
  private async callArtifactParents(relatives: readonly string[], allowMissing = false, prepared?: Readonly<CallArtifactLexicalPlan>): Promise<Map<string, FileIdentity>> {
    return (await this.inspectCallArtifactPaths([], relatives, allowMissing, prepared)).parents;
  }

  private confirmCallArtifactParents(expected: ReadonlyMap<string, FileIdentity>, current: ReadonlyMap<string, FileIdentity>): void {
    for (const [file, identity] of expected) {
      const actual = current.get(file);
      if (!actual || !sameFile(identity, actual)) throw new Error("Call artifact parent changed; publication was not confirmed.");
    }
  }

  /** A stable opened regular single-link file must contain every byte, not merely report a matching size. */
  private async verifyCallArtifactBytes(relative: string, written: FileIdentity, expected: Buffer,
    parents: ReadonlyMap<string, FileIdentity>, sourceBaseline: BigIntStats | null, parentRelatives: readonly string[],
    prepared?: Readonly<CallArtifactLexicalPlan>): Promise<void> {
    const plan = prepared ?? this.callArtifactLexicalPlan([relative], parentRelatives);
    const before = await this.inspectCallArtifactPaths([relative], parentRelatives, false, plan);
    const [{ resolved, leaf }] = before.paths;
    if (leaf.status === "rejected") throw leaf.reason;
    if (!leaf.value.isFile() || leaf.value.nlink !== 1n) throw new Error("Call artifact requires a regular single-link file.");
    if (sourceBaseline && (!sameFile(leaf.value, written) || !sameCallArtifactFile(leaf.value, sourceBaseline))) throw new Error(TEMPORARY_REPLACED);
    this.confirmCallArtifactParents(parents, before.parents);
    this.confirmCallArtifactRoot(plan.root);
    const handle = await fs.open(resolved, "r");
    try {
      this.confirmCallArtifactRoot(plan.root);
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile() || opened.nlink !== 1n || !sameCallArtifactFile(opened, leaf.value)
        || sourceBaseline && !sameFile(opened, written) || opened.size !== BigInt(expected.length)) throw new Error("Call artifact file changed while opened.");
      const namedGuard = await this.inspectCallArtifactPaths([relative], parentRelatives, false, plan);
      const [{ leaf: named }] = namedGuard.paths;
      if (named.status === "rejected") throw named.reason;
      if (!named.value.isFile() || named.value.nlink !== 1n || !sameCallArtifactFile(named.value, opened)) throw new Error("Call artifact path no longer names the opened file.");
      this.confirmCallArtifactParents(parents, namedGuard.parents);
      const buffer = Buffer.alloc(Math.min(64 * 1024, Math.max(1, expected.length)));
      for (let offset = 0; offset < expected.length;) {
        this.confirmCallArtifactRoot(plan.root);
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, expected.length - offset), offset);
        if (bytesRead <= 0 || !buffer.subarray(0, bytesRead).equals(expected.subarray(offset, offset + bytesRead))) throw new Error("Call artifact bytes did not match the complete write.");
        offset += bytesRead;
      }
      this.confirmCallArtifactRoot(plan.root);
      const after = await handle.stat({ bigint: true }), finalGuard = await this.inspectCallArtifactPaths([relative], parentRelatives, false, plan);
      const [{ leaf: final }] = finalGuard.paths;
      if (final.status === "rejected") throw final.reason;
      if (!after.isFile() || after.nlink !== 1n || !sameCallArtifactFile(opened, after)
        || !final.value.isFile() || final.value.nlink !== 1n || !sameCallArtifactFile(final.value, after)) throw new Error("Call artifact changed while its bytes were confirmed.");
      this.confirmCallArtifactParents(parents, finalGuard.parents);
    } finally { await handle.close(); }
    this.confirmCallArtifactRoot(plan.root);
  }

  /**
   * Publishes only the four request/meta artifacts. beforeWrite is deliberately early and runs once:
   * a read-only guard must reject before even creating a staging directory. All temporary bytes stay
   * under run/call-artifact-staging/, outside calls/, until synced, closed and confirmed by FD.
   *
   * Each rename attempt rechecks the original source, original target baseline and both directory
   * chains. EXDEV is a failure, never a copy fallback. Node has no renameat: an instantaneous directory
   * redirection between the last check and rename cannot be excluded. The independent post-rename
   * opened-FD/single-link/parent/full-byte check reports uncertainty, not false success. As in
   * writeText, a filesystem giving a new file id at rename can pass only through complete stable
   * opened bytes; that is not a claim that its id equals the original write.
   *
   * Failure leaves this operation's unique staging file wherever it remains; it is never truncated,
   * deleted, reused or recursively cleaned. Success only renames it away. Other failed files and the
   * private staging directory stay untouched. CallRecords uses this only for request preparation;
   * receipt, raw-answer and later-status saving retain their original writer and recovery contract.
   */
  private async writeCallArtifactContent(normalized: string, content: () => string | Uint8Array): Promise<void> {
    try {
      const operationRoot = this.root;
      await this.options.beforeWrite?.(normalized, "write");
      this.confirmCallArtifactRoot(operationRoot);
      const given = content(), expected = typeof given === "string" ? Buffer.from(given, "utf8") : Buffer.from(given);
      const staging = CALL_ARTIFACT_STAGING_ROOT + "/" + randomUUID() + ".tmp";
      const guardRelatives = Object.freeze([staging, normalized]);
      // Five local immutable lexical shapes; no stats, identities, outcomes or baselines are stored here.
      const initialPlan = this.callArtifactLexicalPlan([normalized, staging], guardRelatives, operationRoot);
      const parentPlan = this.callArtifactLexicalPlan([], guardRelatives, operationRoot);
      const sourcePlan = this.callArtifactLexicalPlan([staging], guardRelatives, operationRoot);
      const targetPlan = this.callArtifactLexicalPlan([normalized], guardRelatives, operationRoot);
      const renamePlan = this.callArtifactLexicalPlan(guardRelatives, guardRelatives, operationRoot);
      const initial = await this.inspectCallArtifactPaths([normalized, staging], guardRelatives, true, initialPlan);
      const [{ resolved: target, leaf: firstTarget }, { resolved: temporary }] = initial.paths;
      let targetBaseline: BigIntStats | null = null;
      if (firstTarget.status === "rejected") { if (!isMissing(firstTarget.reason)) throw firstTarget.reason; }
      else {
        if (!firstTarget.value.isFile() || firstTarget.value.nlink !== 1n) throw new Error("Call artifact target requires a regular single-link file.");
        targetBaseline = firstTarget.value;
      }
      const initialParents = initial.parents;
      this.confirmCallArtifactRoot(operationRoot);
      await fs.mkdir(path.dirname(temporary), { recursive: true });
      const openingParents = await this.callArtifactParents(guardRelatives, true, parentPlan);
      this.confirmCallArtifactParents(initialParents, openingParents);
      this.confirmCallArtifactRoot(operationRoot);
      const handle = await fs.open(temporary, "wx");
      let written: BigIntStats;
      try {
        this.confirmCallArtifactRoot(operationRoot);
        const opened = await handle.stat({ bigint: true }), openedGuard = await this.inspectCallArtifactPaths([staging], guardRelatives, true, sourcePlan);
        const [{ leaf }] = openedGuard.paths;
        if (leaf.status === "rejected") throw leaf.reason;
        if (!opened.isFile() || opened.nlink !== 1n || !leaf.value.isFile() || leaf.value.nlink !== 1n || !sameFile(opened, leaf.value)) throw new Error(TEMPORARY_REPLACED);
        this.confirmCallArtifactParents(openingParents, openedGuard.parents);
        this.confirmCallArtifactRoot(operationRoot);
        await handle.writeFile(expected);
        this.confirmCallArtifactRoot(operationRoot);
        await handle.sync();
        this.confirmCallArtifactRoot(operationRoot);
        written = await handle.stat({ bigint: true });
        const savedGuard = await this.inspectCallArtifactPaths([staging], guardRelatives, true, sourcePlan);
        const [{ leaf: saved }] = savedGuard.paths;
        if (saved.status === "rejected") throw saved.reason;
        if (!written.isFile() || written.nlink !== 1n || written.size !== BigInt(expected.length)
          || !saved.value.isFile() || saved.value.nlink !== 1n || !sameFile(opened, written) || !sameCallArtifactFile(saved.value, written)) throw new Error(TEMPORARY_REPLACED);
        this.confirmCallArtifactParents(openingParents, savedGuard.parents);
      } finally { await handle.close(); }
      const beforeTargetMkdir = await this.inspectCallArtifactPaths([normalized], guardRelatives, true, targetPlan);
      this.confirmCallArtifactParents(openingParents, beforeTargetMkdir.parents);
      this.confirmCallArtifactRoot(operationRoot);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const closedGuard = await this.inspectCallArtifactPaths([staging], guardRelatives, false, sourcePlan);
      const renameParents = closedGuard.parents;
      this.confirmCallArtifactParents(openingParents, renameParents);
      const [{ leaf: closedSource }] = closedGuard.paths;
      if (closedSource.status === "rejected") throw closedSource.reason;
      if (!closedSource.value.isFile() || closedSource.value.nlink !== 1n || !sameFile(closedSource.value, written)
        || closedSource.value.size !== BigInt(expected.length)) throw new Error(TEMPORARY_REPLACED);
      const sourceBaseline = closedSource.value;
      const checkRename = async () => {
        const guard = await this.inspectCallArtifactPaths(guardRelatives, guardRelatives, false, renamePlan);
        const [source, destination] = guard.paths;
        if (source.leaf.status === "rejected") throw source.leaf.reason;
        if (!source.leaf.value.isFile() || source.leaf.value.nlink !== 1n || !sameCallArtifactFile(source.leaf.value, sourceBaseline)) throw new Error(TEMPORARY_REPLACED);
        if (destination.leaf.status === "rejected") {
          if (!isMissing(destination.leaf.reason)) throw destination.leaf.reason;
          if (targetBaseline) throw new Error("Call artifact target changed before publication.");
        } else if (!targetBaseline || !destination.leaf.value.isFile() || destination.leaf.value.nlink !== 1n
          || !sameCallArtifactFile(destination.leaf.value, targetBaseline)) throw new Error("Call artifact target changed before publication.");
        const currentParents = guard.parents;
        this.confirmCallArtifactParents(renameParents, currentParents);
        if (source.leaf.value.dev !== currentParents.get(path.dirname(destination.resolved))?.dev) throw Object.assign(new Error("Call artifact publication must remain on one volume."), { code: "EXDEV" });
        return { source, destination };
      };
      for (let attempt = 0; ; attempt++) {
        await checkRename();
        await this.verifyCallArtifactBytes(staging, written, expected, renameParents, sourceBaseline, guardRelatives, sourcePlan);
        const { source, destination } = await checkRename();
        this.confirmCallArtifactRoot(operationRoot);
        try { await fs.rename(source.resolved, destination.resolved); break; }
        catch (error) {
          if (!windowsSharingViolation(error) || attempt >= CALL_ARTIFACT_REPLACEMENT_RETRY_DELAYS_MS.length) throw error;
          await pause(CALL_ARTIFACT_REPLACEMENT_RETRY_DELAYS_MS[attempt]);
        }
      }
      // No cleanup is attempted through either path, including when this independent confirmation fails.
      await this.verifyCallArtifactBytes(normalized, written, expected, renameParents, null, guardRelatives, targetPlan);
      this.confirmCallArtifactRoot(operationRoot);
    } catch (error) { throw new StorageIoError("write", normalized, error); }
  }

  async writeCallArtifact(relative: string, content: string | Uint8Array): Promise<void> {
    const normalized = this.callArtifactPath(relative);
    await this.writeCallArtifactContent(normalized, () => content);
  }

  async writeCallArtifactJson(relative: string, value: unknown): Promise<void> {
    const normalized = this.callArtifactPath(relative);
    await this.writeCallArtifactContent(normalized, () => jsonFileText(value));
  }

  /**
   * Whether a file opened by its task path is the file the path names now. The path is checked (a component
   * that is a link or junction is thrown, as everywhere in this store), and the opened file is compared by
   * identity (device and file id) with the lstat of the path's last component made in that same examination:
   * one batch of lstat calls, and no later call by path (post-M8 review, second block: a separate lstat after
   * the check let a junction swapped back for the check and in again for that lstat pass it). A missing file
   * is not the opened file.
   */
  private async namesOpened(handle: FileHandle, relative: string): Promise<boolean> {
    const opened = await handle.stat({ bigint: true });
    const [{ leaf }] = await this.inspect([relative]);
    if (leaf.status === "rejected") { if (isMissing(leaf.reason)) return false; throw leaf.reason; }
    return leaf.value.isFile() && leaf.value.ino === opened.ino && leaf.value.dev === opened.dev;
  }

  /**
   * Checks a file just opened by its path, before anything is written through the handle (namesOpened).
   * Otherwise the handle is closed and the failure thrown (`changed` when the path now names another file or
   * none). Shared by openForAppend and writeText's temporary file.
   */
  private async verifyOpened(handle: FileHandle, relative: string, changed: string): Promise<void> {
    let same: boolean;
    try { same = await this.namesOpened(handle, relative); }
    catch (error) { await handle.close().catch(() => undefined); throw error; }
    if (!same) { await handle.close().catch(() => undefined); throw new Error(changed); }
  }

  /**
   * The same check after writing through the handle, before it is closed (post-M8 review, second block): the
   * write fails when the path no longer names the opened file, or cannot be checked, so a write the check
   * before it let through is not reported done. `undo` removes the bytes written where the handle allows it
   * (writeText's temporary file); an append-only handle cannot be truncated on Windows (EPERM), so the bytes
   * of an append stay in the file that was opened. The caller closes the handle.
   */
  private async verifyWritten(handle: FileHandle, relative: string, changed: string, undo?: () => Promise<void>): Promise<void> {
    let failure: unknown = null;
    try { if (!await this.namesOpened(handle, relative)) failure = new Error(changed); }
    catch (error) { failure = error; }
    if (failure === null) return;
    if (undo) await undo().catch(() => undefined);
    throw failure;
  }

  /**
   * Opens an append-only file of the task for appending, checked after the last hook before the write
   * (M7, closing the window registered in M5: the path was checked only before beforeWrite, so a
   * directory replaced by a junction in between let a line be appended outside the task). The path is
   * checked again after beforeWrite, the file is opened (a Windows sharing violation is retried boundedly,
   * sweep of 2026-09-27, the path checked again after each wait, post-M8 review, second block), and the path
   * is checked once more with the opened file compared by identity (verifyOpened): a component turned into a
   * link or junction, or a file swapped in between, fails the append before any byte is written. After the
   * write the same check is made again (verifyWritten, appendLine and appendText).
   *
   * What remains, here and for writeText's temporary file (Node has no openat and no way to write by a handle
   * to a path checked through that handle, so every check resolves the path again; post-M8 review, second
   * block, correcting "at most an empty file"):
   * - A junction in place for the instant between a check and the open that follows it can make the open
   *   create an empty file where the junction points. Nothing is written to it unless the check after the open
   *   is passed as well, which takes a second swap within that check's one batch of lstat calls (the directory
   *   seen as real, then the last component resolved through the junction).
   * - Such a write is then reported done only if the check after the write is passed the same way. Otherwise it
   *   fails: an append's bytes stay in the file outside and the append is reported failed (RunLog holds a
   *   best-effort line and writes it again); writeText's temporary file is truncated. writeText's rename keeps
   *   the window registered in M7 (M7-13), now checked on both sides; what remains of it is described at
   *   replaceAtomically.
   * - The recursive mkdir before the checks (writeText, appendLine, appendText; since M2) follows a junction
   *   swapped in after the first check and creates the missing directories where it points. They stay there,
   *   empty: a file is created in them only as the first point describes.
   */
  private async openForAppend(normalized: string, flags: "a" | "a+"): Promise<FileHandle> {
    await this.options.beforeWrite?.(normalized, "append");
    const target = await this.safePath(normalized);
    const handle = await openRetryingSharingViolations(target, flags, () => this.safePath(normalized));
    await this.verifyOpened(handle, normalized, "The append-only file changed while it was opened; nothing was appended.");
    return handle;
  }

  /**
   * Appends one line to an append-only record (events, activity). A last line torn by a crash or
   * power loss (no final newline) is closed first, so the new record never continues it. durable
   * (M10a review, batch 3): the line is forced to disk (sync) before the append is reported done, as
   * writeText and appendText do, for a record that later steps rely on: a later durable write (a
   * completed redo intent, an authoritative file) must never survive a power loss that the line did not
   * (run/redo-history.jsonl, run/edits.jsonl). Events and activity lines stay without it.
   */
  async appendLine(relative: string, line: string, options: { durable?: boolean } = {}): Promise<void> {
    const normalized = this.relative(relative);
    if (line.includes("\n")) throw new Error("An appended record must be a single line.");
    if (inInherited(normalized)) throw new InheritedReadOnlyError(normalized);
    try {
      const target = await this.safePath(normalized);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await this.safePath(normalized);
      const handle = await this.openForAppend(normalized, "a+");
      try {
        const { size } = await handle.stat();
        let prefix = "";
        if (size > 0) {
          const last = Buffer.alloc(1);
          await handle.read(last, 0, 1, size - 1);
          if (last[0] !== 0x0a) prefix = "\n";
        }
        await handle.appendFile(`${prefix}${line}\n`, "utf8");
        if (options.durable) await handle.sync();
        await this.verifyWritten(handle, normalized, APPEND_CHANGED);
      } finally { await handle.close(); }
    } catch (error) { throw new StorageIoError("append", normalized, error); }
  }

  /**
   * Appends text to an append-only document (the revision record; the user goal record is rewritten
   * whole with writeText, engine.ts appendUserGoal). The bytes are appended as given; the caller checks
   * the known prefix first and never truncates (revisionRecord.ts).
   */
  async appendText(relative: string, text: string): Promise<void> {
    const normalized = this.relative(relative);
    if (inInherited(normalized)) throw new InheritedReadOnlyError(normalized);
    try {
      const target = await this.safePath(normalized);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await this.safePath(normalized);
      const handle = await this.openForAppend(normalized, "a");
      try {
        await handle.appendFile(text, "utf8");
        await handle.sync();
        await this.verifyWritten(handle, normalized, APPEND_CHANGED);
      } finally { await handle.close(); }
    } catch (error) { throw new StorageIoError("append", normalized, error); }
  }

  /**
   * Moves an engine file aside (same directory, name <base>.unreadable-<stamp><ext>) so that its
   * bytes are kept while the engine no longer reads it. Returns the new relative path.
   */
  async moveAside(relative: string, stamp: string): Promise<string> {
    const normalized = this.relative(relative);
    const extension = path.posix.extname(normalized);
    const moved = `${normalized.slice(0, normalized.length - extension.length)}.unreadable-${stamp.replace(/[^0-9A-Za-z-]/g, "-")}${extension}`;
    this.relative(moved);
    if (inInherited(normalized)) throw new InheritedReadOnlyError(normalized);
    try {
      const source = await this.safePath(normalized), target = await this.safePath(moved);
      await this.options.beforeWrite?.(moved, "write");
      for (let attempt = 0; ; attempt++) {
        try { await fs.rename(source, target); break; }
        catch (error) {
          if (!windowsSharingViolation(error) || attempt >= WINDOWS_RENAME_RETRY_DELAYS_MS.length) throw error;
          await pause(WINDOWS_RENAME_RETRY_DELAYS_MS[attempt]);
        }
      }
    } catch (error) { throw new StorageIoError("write", moved, error); }
    return moved;
  }

  /**
   * Size and modification time (ns, as text) of a regular task file, or null when it does not exist (M10a: the
   * (mtime, size) prefilter of external-edit detection). The path is checked as for every read.
   */
  async fileStat(relative: string): Promise<{ size: number; mtimeNs: string } | null> {
    const normalized = this.relative(relative);
    try {
      const [{ leaf }] = await this.inspect([normalized]);
      if (leaf.status === "rejected") { if (isMissing(leaf.reason)) return null; throw leaf.reason; }
      if (!leaf.value.isFile()) throw new Error("Not a regular file.");
      return { size: Number(leaf.value.size), mtimeNs: String(leaf.value.mtimeNs) };
    } catch (error) { throw new StorageIoError("read", normalized, error); }
  }

  /**
   * fileStat for many task files in one examination (one lstat per distinct path component, as inspect does): each path
   * maps to its size and modification time, or null when it does not exist or is not a regular file. A path whose check
   * fails (a link or junction in it) is a storage failure, as for every read.
   */
  async statMany(relatives: readonly string[]): Promise<Map<string, { size: number; mtimeNs: string } | null>> {
    const normalized = relatives.map(relative => this.relative(relative));
    const result = new Map<string, { size: number; mtimeNs: string } | null>();
    if (!normalized.length) return result;
    let inspected: { resolved: string; leaf: PromiseSettledResult<BigIntStats> }[];
    try { inspected = await this.inspect(normalized); }
    catch (error) { throw new StorageIoError("read", normalized[0], error); }
    for (const [index, { leaf }] of inspected.entries()) {
      if (leaf.status === "rejected") {
        if (!isMissing(leaf.reason)) throw new StorageIoError("read", normalized[index], leaf.reason);
        result.set(normalized[index], null);
      } else result.set(normalized[index], leaf.value.isFile() ? { size: Number(leaf.value.size), mtimeNs: String(leaf.value.mtimeNs) } : null);
    }
    return result;
  }

  /**
   * Moves a file or a directory of the task to another task path that does not exist yet (M10a: a redone stage's
   * delivery into history/, the anchor aside and back). The parent of the target is created. Both paths are checked
   * as everywhere in this store; a target that exists is refused (EEXIST), so nothing is ever overwritten. A Windows
   * sharing violation (a file of a directory held open for a moment) is retried with the delays of an atomic
   * replacement; one that lasts fails the move, and nothing was moved.
   */
  async moveEntry(from: string, to: string): Promise<void> {
    const source = this.relative(from), target = this.relative(to);
    for (const side of [source, target]) if (inInherited(side)) throw new InheritedReadOnlyError(side);
    try {
      const [origin] = await this.inspect([source]);
      if (origin.leaf.status === "rejected") throw origin.leaf.reason;
      if (!origin.leaf.value.isFile() && !origin.leaf.value.isDirectory()) throw new Error("Only a regular file or a directory is moved.");
      const resolvedTarget = await this.safePath(target);
      await fs.mkdir(path.dirname(resolvedTarget), { recursive: true });
      await this.options.beforeWrite?.(target, "write");
      for (let attempt = 0; ; attempt++) {
        const [checkedSource, checkedTarget] = await this.inspect([source, target]);
        if (checkedSource.leaf.status === "rejected") throw checkedSource.leaf.reason;
        if (checkedTarget.leaf.status === "fulfilled") throw Object.assign(new Error(`${target} already exists; nothing is overwritten.`), { code: "EEXIST" });
        if (!isMissing(checkedTarget.leaf.reason)) throw checkedTarget.leaf.reason;
        try { await fs.rename(checkedSource.resolved, checkedTarget.resolved); return; }
        catch (error) {
          if (!windowsSharingViolation(error) || attempt >= WINDOWS_RENAME_RETRY_DELAYS_MS.length) throw error;
          await pause(WINDOWS_RENAME_RETRY_DELAYS_MS[attempt]);
        }
      }
    } catch (error) { throw new StorageIoError("write", target, error); }
  }

  /**
   * Removes a task directory that holds nothing but empty directories (M10a: the empty history/ folders a rolled-back
   * redo leaves). A directory holding any file is left as it is; nothing but empty directories is ever removed.
   * Returns whether it was removed.
   */
  async removeEmptyDirectories(relative: string): Promise<boolean> {
    const normalized = this.relative(relative);
    if (inInherited(normalized)) throw new InheritedReadOnlyError(normalized);
    try {
      const [{ resolved, leaf }] = await this.inspect([normalized]);
      if (leaf.status === "rejected") { if (isMissing(leaf.reason)) return false; throw leaf.reason; }
      if (!leaf.value.isDirectory()) return false;
      for (const entry of await fs.readdir(resolved)) if (!await this.removeEmptyDirectories(`${normalized}/${entry}`)) return false;
      await this.options.beforeWrite?.(normalized, "write");
      await fs.rmdir(resolved);
      return true;
    } catch (error) { throw new StorageIoError("write", normalized, error); }
  }

  /**
   * Removes one regular task file (M13a part D: a version file of the local part of the Final Report that the same sync wrote and whose
   * line in final/local-conclusions.jsonl did not get in, so that no number is skipped; localConclusion.ts). The path is checked as for
   * every write; a missing path is left (false), anything but a regular file is refused. Returns whether it was removed.
   */
  async removeFile(relative: string): Promise<boolean> {
    const normalized = this.relative(relative);
    if (inInherited(normalized)) throw new InheritedReadOnlyError(normalized);
    try {
      const [{ resolved, leaf }] = await this.inspect([normalized]);
      if (leaf.status === "rejected") { if (isMissing(leaf.reason)) return false; throw leaf.reason; }
      if (!leaf.value.isFile()) throw new Error("Only a regular file is removed.");
      await this.options.beforeWrite?.(normalized, "write");
      await fs.unlink(resolved);
      return true;
    } catch (error) { throw new StorageIoError("write", normalized, error); }
  }

  /**
   * M10a part B: makes a complete staging directory of the task (a top-level name, inherited.staging-<uuid>) the task's
   * inherited/ by one rename; inherited/ must not exist yet (nothing is ever replaced). This is the only way inherited/
   * appears; afterwards every mutation there is refused (InheritedReadOnlyError).
   */
  async publishInherited(staging: string): Promise<void> {
    const source = this.relative(staging);
    if (!/^inherited\.staging-[0-9a-f-]{36}$/.test(source)) throw new Error("Only a staging directory inherited.staging-<uuid> becomes inherited/.");
    try {
      await this.options.beforeWrite?.(INHERITED_ROOT, "write");
      for (let attempt = 0; ; attempt++) {
        const [checkedSource, checkedTarget] = await this.inspect([source, INHERITED_ROOT]);
        if (checkedSource.leaf.status === "rejected") throw checkedSource.leaf.reason;
        if (!checkedSource.leaf.value.isDirectory()) throw new Error(`${source} is not a directory.`);
        if (checkedTarget.leaf.status === "fulfilled") throw Object.assign(new Error(`${INHERITED_ROOT}/ already exists; nothing is overwritten.`), { code: "EEXIST" });
        if (!isMissing(checkedTarget.leaf.reason)) throw checkedTarget.leaf.reason;
        try { await fs.rename(checkedSource.resolved, checkedTarget.resolved); return; }
        catch (error) {
          if (!windowsSharingViolation(error) || attempt >= WINDOWS_RENAME_RETRY_DELAYS_MS.length) throw error;
          await pause(WINDOWS_RENAME_RETRY_DELAYS_MS[attempt]);
        }
      }
    } catch (error) { throw new StorageIoError("write", INHERITED_ROOT, error); }
  }

  async list(relative: string): Promise<string[]> {
    this.relative(relative, true);
    try { return (await fs.readdir(await this.safePath(relative, true))).sort(); }
    catch (error) { if (isMissing(error)) return []; throw new StorageIoError("list", relative, error); }
  }

  async readState(): Promise<RunState> {
    const state = await this.readJson<RunState>("run/state.json");
    try { validateRunState(state); }
    catch (error) { throw new StorageIoError("read", "run/state.json", error); }
    return state;
  }

  async writeState(state: RunState): Promise<void> {
    validateRunState(state);
    await this.writeJson("run/state.json", state);
  }

  private ownerPid(): number { return this.options.lockOwnerPid ?? process.pid; }
  private alive(pid: number): boolean { return (this.options.isProcessAlive ?? defaultIsAlive)(pid); }

  /**
   * Removes this owner's lock file. Windows sharing violations are retried boundedly; if the file
   * still cannot be removed, a note is returned instead of an error, so the action's result stands.
   * The lock then names this process with a nonce it no longer holds, and the next acquisition in
   * this process recovers it (another process recovers it once this one has exited).
   */
  private async release(relative: string, owner: LockOwner): Promise<string | null> {
    heldLockNonces.delete(owner.nonce);
    try {
      const target = await this.safePath(relative);
      for (let attempt = 0; ; attempt++) {
        try {
          await this.options.beforeWrite?.(relative, "unlock");
          const saved = parseOwner(await fs.readFile(target, "utf8"));
          if (saved?.pid === owner.pid && saved.nonce === owner.nonce) await fs.unlink(target);
          return null;
        } catch (error) {
          if (isMissing(error)) return null;
          if (!windowsSharingViolation(error) || attempt >= WINDOWS_RENAME_RETRY_DELAYS_MS.length) throw error;
          await pause(WINDOWS_RENAME_RETRY_DELAYS_MS[attempt]);
        }
      }
    } catch (error) {
      return `The task lock ${relative} could not be removed after the operation (${errorText(error)}). It is recovered at the next operation of this process, or by another process once this one has exited.`;
    }
  }

  /**
   * Creates the lock file with its owner record already complete: the record is written and synced
   * to a temporary file, then hard-linked to the lock name (atomic, fails if the name exists). On a
   * file system without hard links the lock is created exclusively and written; if that write
   * fails, the file this call created is removed.
   */
  private async createLockFile(target: string, owner: LockOwner): Promise<void> {
    const record = JSON.stringify(owner);
    const temporary = `${target}.${owner.nonce}.tmp`;
    const handle = await fs.open(temporary, "wx");
    try {
      try { await handle.writeFile(record); await handle.sync(); } finally { await handle.close(); }
      try { await fs.link(temporary, target); return; }
      catch (error) { if (isExisting(error) || !LINK_UNSUPPORTED.includes((error as NodeJS.ErrnoException)?.code ?? "")) throw error; }
      const direct = await fs.open(target, "wx");
      try { await direct.writeFile(record); await direct.sync(); await direct.close(); }
      catch (error) { await direct.close().catch(() => undefined); await fs.unlink(target).catch(() => undefined); throw error; }
    } finally { await fs.unlink(temporary).catch(() => undefined); }
  }

  private async acquire(relative: string, owner: LockOwner, notes: string[], depth = 0): Promise<void> {
    if (depth > 16) throw new TaskBusyError();
    const target = await this.safePath(relative);
    try {
      await this.createLockFile(target, owner);
      heldLockNonces.add(owner.nonce);
      return;
    } catch (error) { if (!isExisting(error)) throw error; }

    let original: string;
    let modified: number;
    try { original = await fs.readFile(target, "utf8"); modified = (await fs.lstat(target)).mtimeMs; }
    catch (error) { if (isMissing(error)) return this.acquire(relative, owner, notes, depth + 1); throw error; }
    const previous = parseOwner(original);
    let recoveryKey: string;
    let reason: string;
    if (previous) {
      // A lock naming this process with a nonce it does not hold was left by an earlier operation of this process.
      const leftByThisProcess = previous.pid === this.ownerPid() && !heldLockNonces.has(previous.nonce);
      if (!leftByThisProcess && this.alive(previous.pid)) throw new TaskBusyError();
      recoveryKey = previous.nonce;
      reason = leftByThisProcess ? "was left by an earlier operation of this process" : `was left by process ${previous.pid}, which is no longer running`;
    } else {
      // Without a readable owner record the lock may still be in creation (another engine's fallback
      // path); only a lock older than the threshold is treated as left by a dead process.
      const age = Date.now() - modified;
      if (age < (this.options.unreadableLockStaleMs ?? UNREADABLE_LOCK_STALE_MS)) throw new TaskBusyError();
      recoveryKey = `unreadable-${createHash("sha256").update(`${modified}\n${original}`).digest("hex").slice(0, 32)}`;
      reason = `had no readable owner record (${original.length} bytes) and was ${Math.round(age / 1000)} s old`;
    }

    // Serialize recovery of this particular dead owner. The same procedure also recovers a
    // process that died while holding a recovery claim; no live lock is ever stolen.
    const recovery = `${LOCK_PREFIX}-recover-${recoveryKey}`;
    const recoveryOwner = { pid: this.ownerPid(), nonce: randomUUID() };
    await this.acquire(recovery, recoveryOwner, notes, depth + 1);
    try {
      let latest: string;
      let latestModified: number;
      try { const file = await this.safePath(relative); latest = await fs.readFile(file, "utf8"); latestModified = (await fs.lstat(file)).mtimeMs; }
      catch (error) { if (isMissing(error)) return await this.acquire(relative, owner, notes, depth + 1); throw error; }
      if (latest !== original || latestModified !== modified) throw new TaskBusyError();
      if (previous && previous.pid !== this.ownerPid() && this.alive(previous.pid)) throw new TaskBusyError();
      await fs.unlink(await this.safePath(relative));
      notes.push(`The task lock ${relative} ${reason}; it was removed and the operation continued.`);
      await this.acquire(relative, owner, notes, depth + 1);
    } finally {
      const note = await this.release(recovery, recoveryOwner);
      if (note) notes.push(note);
    }
  }

  /**
   * Runs the action under the cross-process task lock; waits for nothing and reports a live owner.
   * An I/O failure while taking the lock is a StorageIoError; a failure to remove the lock
   * afterwards is returned as a lock note and never replaces the action's result.
   */
  async tryWithLock<T>(action: () => Promise<T>, options: { existingRootOnly?: boolean } = {}): Promise<LockedResult<T>> {
    await this.safePath("", true);
    if (!options.existingRootOnly) await fs.mkdir(this.root, { recursive: true });
    await this.safePath("", true);
    const owner = { pid: this.ownerPid(), nonce: randomUUID() };
    const lockNotes: string[] = [];
    try { await this.acquire(LOCK_NAME, owner, lockNotes); }
    catch (error) {
      if (error instanceof TaskBusyError) return { acquired: false };
      throw error instanceof StorageIoError ? error : new StorageIoError("write", LOCK_NAME, error);
    }
    let value: T;
    try { value = await action(); }
    catch (error) { await this.release(LOCK_NAME, owner); throw error; }
    const note = await this.release(LOCK_NAME, owner);
    if (note) lockNotes.push(note);
    return { acquired: true, value, lockNotes };
  }

  async withLock<T>(action: () => Promise<T>): Promise<T> {
    const result = await this.tryWithLock(action);
    if (!result.acquired) throw new TaskBusyError();
    return result.value;
  }
}
