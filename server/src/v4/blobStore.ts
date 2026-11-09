import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { requireSafeSessionId } from "../services/sessionIdentity.js";

export interface V4BlobRef { schemaVersion: "v4-blob-ref-v1"; sha256: string; byteLength: number }
export interface V4BlobLimits { maxBlobBytes: number; maxSessionBytes: number; maxSessionBlobs: number }
export const V4_BLOB_DEFAULT_LIMITS: Readonly<V4BlobLimits> = Object.freeze({ maxBlobBytes: 40 * 1024 * 1024, maxSessionBytes: 256 * 1024 * 1024, maxSessionBlobs: 2048 });
export class V4BlobIntegrityError extends Error {}
export class V4BlobLimitError extends Error {}
export class V4BlobConflictError extends Error {}
const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const shaPattern = /^[a-f0-9]{64}$/;
const claimPattern = /^claim-(0|[1-9]\d*)\.json$/;
interface Claim { schemaVersion: "v4-blob-quota-v1"; sessionId: string; index: number; previousSha256: string | null; blob: V4BlobRef }
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const samePath = (a: string, b: string) => process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);

export function validateV4BlobRef(value: unknown): value is V4BlobRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return Object.keys(ref).sort().join(",") === "byteLength,schemaVersion,sha256" && ref.schemaVersion === "v4-blob-ref-v1"
    && typeof ref.sha256 === "string" && shaPattern.test(ref.sha256) && Number.isSafeInteger(ref.byteLength) && Number(ref.byteLength) >= 0;
}

/** Engine-owned storage, not a sandbox against an adversary racing local filesystem renames. */
export async function requireV4BlobDirectory(directory: string, create: boolean): Promise<boolean> {
  const absolute = path.resolve(directory);
  const root = path.parse(absolute).root;
  let current = root;
  for (const part of absolute.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const stat = await fs.lstat(current);
      if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await fs.realpath(current), current)) throw new V4BlobIntegrityError("Blob directory contains a link or non-directory.");
    } catch (error) {
      if (!missing(error)) throw error;
      if (!create) return false;
      try { await fs.mkdir(current); } catch (failure) { if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure; }
      const stat = await fs.lstat(current);
      if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await fs.realpath(current), current)) throw new V4BlobIntegrityError("Unsafe created blob directory.");
    }
  }
  return true;
}

async function plainFile(filename: string, maxBytes: number): Promise<Buffer> {
  await requireV4BlobDirectory(path.dirname(filename), false);
  const before = await fs.lstat(filename);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maxBytes || !samePath(await fs.realpath(filename), filename)) throw new V4BlobIntegrityError("Unsafe or oversized blob file.");
  const handle = await fs.open(filename, "r");
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== before.size || opened.ino !== before.ino || opened.dev !== before.dev) throw new V4BlobIntegrityError("Blob identity changed while opening.");
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) throw new V4BlobIntegrityError("Blob was truncated while reading.");
      offset += chunk.bytesRead;
    }
    const extra = await handle.read(Buffer.alloc(1), 0, 1, offset);
    if (extra.bytesRead || (await handle.stat()).size !== before.size) throw new V4BlobIntegrityError("Blob length changed while reading.");
    return bytes;
  } finally { await handle.close(); }
}

/** Immutable same-filesystem publish. A failed CAS may leave charged, unreferenced blobs; never auto-delete evidence. */
export class V4BlobStore {
  readonly rootPath: string;
  readonly limits: V4BlobLimits;
  constructor(options: { rootPath: string; limits?: Partial<V4BlobLimits> }) {
    if (!options.rootPath?.trim()) throw new V4BlobIntegrityError("An explicit blob root is required.");
    this.rootPath = path.resolve(options.rootPath);
    this.limits = Object.freeze({ ...V4_BLOB_DEFAULT_LIMITS, ...options.limits });
    if (Object.keys(this.limits).some(key => !Object.hasOwn(V4_BLOB_DEFAULT_LIMITS, key))) throw new V4BlobLimitError("Unknown blob limit.");
    for (const key of Object.keys(V4_BLOB_DEFAULT_LIMITS) as Array<keyof V4BlobLimits>) {
      if (!Number.isSafeInteger(this.limits[key]) || this.limits[key] < 1 || this.limits[key] > V4_BLOB_DEFAULT_LIMITS[key]) throw new V4BlobLimitError(`Invalid ${key}; limits may only narrow the declared envelope.`);
    }
  }
  private directory(sessionId: string): string {
    const id = requireSafeSessionId(sessionId);
    if (!/^v4-[A-Za-z0-9]/.test(id)) throw new V4BlobIntegrityError("A v4 session scope is required.");
    return path.join(this.rootPath, id);
  }
  private async claims(sessionId: string, create: boolean): Promise<{ claims: Claim[]; tailSha: string | null }> {
    const directory = this.directory(sessionId);
    if (!await requireV4BlobDirectory(directory, create)) return { claims: [], tailSha: null };
    const entries = (await fs.readdir(directory)).filter(name => {
      if (name.startsWith("claim-") && !claimPattern.test(name)) throw new V4BlobIntegrityError("Malformed blob quota journal name.");
      return claimPattern.test(name);
    }).sort((a, b) => Number(a.match(claimPattern)![1]) - Number(b.match(claimPattern)![1]));
    if (entries.length > this.limits.maxSessionBlobs) throw new V4BlobLimitError("Persisted blob count exceeds this declared session limit.");
    const claims: Claim[] = [];
    let tailSha: string | null = null;
    let total = 0;
    const identities = new Set<string>();
    for (const [index, name] of entries.entries()) {
      if (name !== `claim-${index}.json`) throw new V4BlobIntegrityError("Blob quota journal has a gap.");
      const bytes = await plainFile(path.join(directory, name), 4096);
      let claim: Claim;
      try { claim = JSON.parse(bytes.toString("utf8")) as Claim; } catch { throw new V4BlobIntegrityError("Unreadable blob quota journal."); }
      if (!claim || Object.keys(claim).sort().join(",") !== "blob,index,previousSha256,schemaVersion,sessionId"
        || claim.schemaVersion !== "v4-blob-quota-v1" || claim.sessionId !== sessionId || claim.index !== index || claim.previousSha256 !== tailSha
        || !validateV4BlobRef(claim.blob) || claim.blob.byteLength > this.limits.maxBlobBytes || identities.has(claim.blob.sha256)) throw new V4BlobIntegrityError("Invalid blob quota identity or chain.");
      total += claim.blob.byteLength;
      if (total > this.limits.maxSessionBytes) throw new V4BlobLimitError("Persisted bytes exceed this declared session limit.");
      identities.add(claim.blob.sha256); claims.push(claim); tailSha = hash(bytes);
    }
    return { claims, tailSha };
  }
  private async publish(directory: string, name: string, bytes: Buffer): Promise<boolean> {
    await requireV4BlobDirectory(directory, true);
    const temporary = path.join(directory, `.pending-${randomUUID()}`);
    const handle = await fs.open(temporary, "wx", 0o600);
    try {
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await requireV4BlobDirectory(directory, false);
      const stat = await fs.lstat(temporary);
      if (!stat.isFile() || stat.isSymbolicLink() || !samePath(await fs.realpath(temporary), temporary)) throw new V4BlobIntegrityError("Unsafe pending blob.");
      try { await fs.link(temporary, path.join(directory, name)); return true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return false; throw error; }
    } finally { await fs.unlink(temporary).catch(() => undefined); }
  }
  async put(sessionId: string, input: Uint8Array): Promise<V4BlobRef> {
    return (await this.putMany(sessionId, [input]))[0];
  }
  /** One operation-local verified journal, never a persistent/instance integrity cache. */
  async putMany(sessionId: string, inputs: readonly Uint8Array[]): Promise<V4BlobRef[]> {
    if (!Array.isArray(inputs)) throw new V4BlobIntegrityError("Blob inputs must be an array.");
    // Copy every input before the first await, including callers of the batch API.
    const items = inputs.map(input => {
      if (!(input instanceof Uint8Array) || input.byteLength > this.limits.maxBlobBytes) throw new V4BlobLimitError("Blob exceeds its declared byte limit.");
      const bytes = Buffer.from(input);
      return { bytes, ref: { schemaVersion: "v4-blob-ref-v1" as const, sha256: hash(bytes), byteLength: bytes.length } };
    });
    const directory = this.directory(sessionId);
    if (!items.length) return [];
    let journal = await this.claims(sessionId, true);
    let bySha = new Map(journal.claims.map(claim => [claim.blob.sha256, claim]));
    let total = journal.claims.reduce((sum, claim) => sum + claim.blob.byteLength, 0);
    const verified = new Set<string>();
    for (const { bytes, ref } of items) {
      if (verified.has(ref.sha256)) continue;
      let reserved = false;
      for (let retry = 0; retry < 12; retry++) {
        const existing = bySha.get(ref.sha256);
        if (existing) {
          if (existing.blob.byteLength !== ref.byteLength) throw new V4BlobIntegrityError("Existing blob length conflicts with its identity.");
          reserved = true; break;
        }
        if (journal.claims.length >= this.limits.maxSessionBlobs || total + ref.byteLength > this.limits.maxSessionBytes)
          throw new V4BlobLimitError("Session blob quota exhausted; prior blobs remain intact.");
        const claim: Claim = { schemaVersion: "v4-blob-quota-v1", sessionId, index: journal.claims.length, previousSha256: journal.tailSha, blob: ref };
        const claimBytes = Buffer.from(JSON.stringify(claim));
        if (await this.publish(directory, `claim-${claim.index}.json`, claimBytes)) {
          journal.claims.push(claim); journal.tailSha = hash(claimBytes); bySha.set(ref.sha256, claim); total += ref.byteLength;
          reserved = true; break;
        }
        // An independent writer won this exact append slot. Verify the entire current chain before retrying.
        journal = await this.claims(sessionId, true);
        bySha = new Map(journal.claims.map(entry => [entry.blob.sha256, entry]));
        total = journal.claims.reduce((sum, entry) => sum + entry.blob.byteLength, 0);
      }
      if (!reserved) throw new V4BlobConflictError("Concurrent blob claims changed repeatedly; no unbounded retry was started.");
      // Existing immutable bytes are still read and SHA-verified on every operation; no pointless temp rewrite.
      try { await this.verifiedBytes(sessionId, ref); }
      catch (error) {
        if (!missing(error)) throw error;
        // A charged new blob may not yet have been published by its concurrent author.
        await this.publish(directory, `${ref.sha256}.blob`, bytes);
        await this.verifiedBytes(sessionId, ref);
      }
      verified.add(ref.sha256);
    }
    return items.map(item => item.ref);
  }
  async read(sessionId: string, ref: V4BlobRef): Promise<Buffer> {
    return (await this.readMany(sessionId, [ref]))[0];
  }
  async readMany(sessionId: string, refs: readonly V4BlobRef[]): Promise<Buffer[]> {
    if (!Array.isArray(refs) || refs.some(ref => !validateV4BlobRef(ref) || ref.byteLength > this.limits.maxBlobBytes)) throw new V4BlobIntegrityError("Invalid blob reference.");
    const requested = refs.map(ref => ({ ...ref }));
    const { claims } = await this.claims(sessionId, false);
    const bySha = new Map(claims.map(claim => [claim.blob.sha256, claim.blob]));
    const verified = new Map<string, Buffer>();
    const result: Buffer[] = [];
    for (const ref of requested) {
      if (bySha.get(ref.sha256)?.byteLength !== ref.byteLength) throw new V4BlobIntegrityError("Blob is not charged and bound to this exact session.");
      let bytes = verified.get(ref.sha256);
      if (!bytes) {
        try { bytes = await this.verifiedBytes(sessionId, ref); }
        catch (error) { if (missing(error)) throw new V4BlobIntegrityError("Referenced immutable blob is missing; no fallback is permitted."); throw error; }
        verified.set(ref.sha256, bytes);
      }
      result.push(Buffer.from(bytes));
    }
    return result;
  }
  private async verifiedBytes(sessionId: string, ref: V4BlobRef): Promise<Buffer> {
    const bytes = await plainFile(path.join(this.directory(sessionId), `${ref.sha256}.blob`), this.limits.maxBlobBytes);
    if (bytes.length !== ref.byteLength || hash(bytes) !== ref.sha256) throw new V4BlobIntegrityError("Immutable blob hash or length mismatch.");
    return bytes;
  }
}
