// Storage-only historical reader (M14a). No legacy controller, policy or provider is imported.
// Integrity disagreements are facts to display, not authority to alter or reject stored science.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

export interface LegacyRoot { key: string; path: string; snapshotSha256?: string }
export type LegacyObject = Record<string, unknown>;
export interface LegacyReadLimit { kind: string; path: string; message: string }
export interface LegacyTaskLocation { rootKey: string; sessionId: string; revisions: number[] }
export interface LegacyArtifactCheck { id: string | null; stageId: string | null; recordedSha256: string | null; canonicalSha256: string; matches: boolean | null }
export interface LegacyLineageLink {
  kind: "forkedFrom" | "linkedContinuation"; sourceSessionId: string; sourceRevision: number;
  recordedSnapshotSha256: string | null; snapshotSha256: string | null; matches: boolean;
}
export interface LegacyProjectRead {
  project: LegacyObject | null; revision: number; wireBytes: Buffer; wireSha256: string; limits: LegacyReadLimit[];
}
export interface LegacyTaskRead {
  storageReadOnly: true;
  source: { rootKey: string; sessionId: string; revision: number; wireSha256: string; payloadSha256: string | null; snapshotSha256: string | null; rootSnapshotSha256: string | null };
  wire: LegacyObject | null; wireBytes: Buffer; session: LegacyObject | null; project: LegacyProjectRead | null;
  artifacts: LegacyArtifactCheck[]; lineage: LegacyLineageLink[]; limits: LegacyReadLimit[]; originalErrors: string[];
}
export interface LegacyReaderOptions {
  /** Read fault injection; production reads still use only the explicitly registered historical roots. */
  beforeRead?: (rootKey: string, relativePath: string) => void | Promise<void>;
}
export class LegacyReadIoError extends Error {
  constructor(readonly rootKey: string, readonly relativePath: string, cause: unknown) {
    super(`Historical storage could not be read at ${relativePath}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "LegacyReadIoError";
  }
  get code(): string | undefined { return (this.cause as NodeJS.ErrnoException | undefined)?.code; }
}
export class LegacyUnsafePathError extends Error {
  constructor(readonly relativePath: string) { super(`Historical storage path is not a plain entry inside its registered root: ${relativePath}`); this.name = "LegacyUnsafePathError"; }
}
const REVISION = /^revision-(0|[1-9]\d*)\.json$/;
const CLAIM = /^claim-(0|[1-9]\d*)\.json$/;
const SHA = /^[a-f0-9]{64}$/;
const ID = /^v4-[A-Za-z0-9][A-Za-z0-9-]*$/;
const object = (value: unknown): value is LegacyObject => !!value && typeof value === "object" && !Array.isArray(value);
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): string | null => typeof value === "string" ? value : null;
export const legacySha256 = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
/** Static registry binding only; publishes no paths and reads no stored scientific content. */
export function legacyRootRegistrySha256(roots: readonly LegacyRoot[]): string {
  const entries = roots.map(root => ({ key: root.key,
    path: process.platform === "win32" ? path.resolve(root.path).toLowerCase() : path.resolve(root.path),
    snapshotSha256: root.snapshotSha256 ?? null })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return legacySha256(JSON.stringify(entries));
}
/** Exactly the old artifact convention (controller.ts:98-104), including localeCompare key order. */
export function legacyCanonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(legacyCanonical).join(",")}]`;
  if (object(value)) return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${legacyCanonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const native = (value: string) => process.platform === "win32" ? path.toNamespacedPath(value) : value;
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const limit = (limits: LegacyReadLimit[], kind: string, relative: string, detail: string) => limits.push({ kind, path: relative, message: detail });
/** Pure digests only: no bytes, parsed objects, task state, limits or successful-read result. */
const CANONICAL_DERIVATION_BOUND = 4_096;
interface CanonicalDerivations { active: boolean; digests: Map<string, string> }
const derivations = (): CanonicalDerivations => ({ active: true, digests: new Map() });
function closeDerivations(memo: CanonicalDerivations): void { memo.active = false; memo.digests.clear(); }
function canonicalDigest(value: unknown, actualBlobSha256: string | undefined, memo: CanonicalDerivations): string {
  const reuse = memo.active && actualBlobSha256 !== undefined;
  const previous = reuse ? memo.digests.get(actualBlobSha256) : undefined;
  if (previous !== undefined) return previous;
  const result = legacySha256(legacyCanonical(value));
  if (reuse && memo.active) {
    if (memo.digests.size >= CANONICAL_DERIVATION_BOUND) {
      const oldest = memo.digests.keys().next().value;
      if (oldest !== undefined) memo.digests.delete(oldest);
    }
    memo.digests.set(actualBlobSha256, result);
  }
  return result;
}
/** This read's complete hydration identity; never stored in the shared pure map. */
interface SnapshotInputs { complete: boolean; slots: string[] }
function snapshotDigest(value: LegacyObject, actualWireSha256: string | undefined, inputs: SnapshotInputs, memo: CanonicalDerivations): string {
  const reuse = memo.active && actualWireSha256 !== undefined && inputs.complete;
  const key = reuse ? `hydrated-snapshot:${legacySha256(JSON.stringify([actualWireSha256, inputs.slots]))}` : undefined;
  const previous = key === undefined ? undefined : memo.digests.get(key);
  if (previous !== undefined) return previous;
  const result = legacySha256(JSON.stringify(value));
  if (key !== undefined && memo.active) {
    if (memo.digests.size >= CANONICAL_DERIVATION_BOUND) {
      const oldest = memo.digests.keys().next().value;
      if (oldest !== undefined) memo.digests.delete(oldest);
    }
    memo.digests.set(key, result);
  }
  return result;
}
/** A single explicit read owns its byte cache, including inside a finite pure-derivation scope. */
interface BlobRead { bytes: Buffer; sha256: string }
interface ReadContext { blobs: Map<string, BlobRead>; canonical: CanonicalDerivations }
const context = (canonical = derivations()): ReadContext => ({ blobs: new Map(), canonical });
function parsed(bytes: Buffer, relative: string, limits: LegacyReadLimit[]): LegacyObject | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!object(value)) throw new Error("Stored JSON is not an object.");
    return value;
  } catch (error) { limit(limits, "invalid_json", relative, message(error)); return null; }
}
function refsIn(value: unknown, result: LegacyObject[] = []): LegacyObject[] {
  if (Array.isArray(value)) value.forEach(item => refsIn(item, result));
  else if (object(value)) {
    if (value.schemaVersion === "v4-blob-ref-v1") result.push(value);
    else Object.values(value).forEach(item => refsIn(item, result));
  }
  return result;
}

export class LegacyTaskReader {
  readonly roots: readonly LegacyRoot[];
  // Async context binds only this callback's pure map; no process/global cache or read DTO.
  private readonly canonicalScope = new AsyncLocalStorage<CanonicalDerivations>();
  constructor(roots: readonly LegacyRoot[], readonly options: LegacyReaderOptions = {}) {
    const keys = new Set<string>();
    this.roots = roots.map(root => {
      if (!/^[A-Za-z0-9_-]+$/.test(root.key) || keys.has(root.key) || !path.isAbsolute(root.path)
        || (root.snapshotSha256 !== undefined && !SHA.test(root.snapshotSha256))) throw new TypeError("Each historical root needs a unique key, an absolute path and, when given, a SHA256 snapshot.");
      keys.add(root.key); return Object.freeze({ ...root, path: path.resolve(root.path) });
    });
    Object.freeze(this.roots);
  }
  root(key: string): LegacyRoot {
    const root = this.roots.find(item => item.key === key);
    if (!root) throw new TypeError("Historical root is not registered.");
    return root;
  }
  private target(key: string, relative: string): string {
    const root = this.root(key);
    if (!relative || path.isAbsolute(relative) || relative.includes("\\") || relative.split("/").some(part => !part || part === "." || part === ".." || part.includes(":"))) throw new LegacyUnsafePathError(relative);
    return path.join(root.path, ...relative.split("/"));
  }
  private async plain(key: string, relative: string, directory: boolean): Promise<string> {
    const root = this.root(key), target = this.target(key, relative);
    for (const candidate of [root.path, ...relative.split("/").map((_, index, parts) => path.join(root.path, ...parts.slice(0, index + 1)))]) {
      const stat = await fs.lstat(native(candidate));
      const last = candidate === target;
      if (stat.isSymbolicLink() || (last && !directory ? !stat.isFile() : !stat.isDirectory())) throw new LegacyUnsafePathError(relative);
    }
    // Every component was checked without following its entry. Resolve the complete path once:
    // any otherwise-unrecognized redirect still differs from this lexical target and is refused.
    // Like the former per-component realpath checks, this is not an atomic check-and-open against hostile concurrent mutation.
    const clean = (value: string) => path.resolve(value.replace(/^\\\\\?\\/, "")).toLowerCase();
    if (clean(await fs.realpath(native(target))) !== clean(target)) throw new LegacyUnsafePathError(relative);
    return native(target);
  }
  async readStorageFile(key: string, relative: string): Promise<Buffer> {
    if (!/^(sessions|blobs|projects|presentations)\//.test(relative)) throw new LegacyUnsafePathError(relative);
    try { await this.options.beforeRead?.(key, relative); return await fs.readFile(await this.plain(key, relative, false)); }
    catch (error) {
      if (missing(error) || error instanceof LegacyUnsafePathError || error instanceof LegacyReadIoError) throw error;
      throw new LegacyReadIoError(key, relative, error);
    }
  }
  async listStorageDirectory(key: string, relative: string): Promise<string[]> {
    if (!/^(sessions|blobs|projects|presentations)(\/|$)/.test(relative)) throw new LegacyUnsafePathError(relative);
    return (await this.names(key, relative)).filter(name => !name.startsWith(".pending-")).sort();
  }
  private async names(key: string, relative: string): Promise<string[]> {
    try { return await fs.readdir(await this.plain(key, relative, true)); }
    catch (error) {
      if (missing(error)) return [];
      if (error instanceof LegacyUnsafePathError) throw error;
      throw new LegacyReadIoError(key, relative, error);
    }
  }
  private async optional(key: string, relative: string, limits: LegacyReadLimit[]): Promise<Buffer | null> {
    try { return await this.readStorageFile(key, relative); }
    catch (error) {
      if (missing(error) || error instanceof LegacyUnsafePathError) { limit(limits, missing(error) ? "missing_file" : "unsafe_path", relative, message(error)); return null; }
      throw error;
    }
  }
  private revisionNames(names: string[], relative: string, limits: LegacyReadLimit[]): number[] {
    const revisions: number[] = [];
    for (const name of names) {
      if (name.startsWith(".pending-")) continue;
      const match = REVISION.exec(name);
      if (match && Number.isSafeInteger(Number(match[1]))) revisions.push(Number(match[1]));
      else if (/^revision-/i.test(name)) limit(limits, "revision_chain", `${relative}/${name}`, "Malformed committed revision filename.");
    }
    return revisions.sort((a, b) => a - b);
  }
  async list(): Promise<LegacyTaskLocation[]> {
    const result: LegacyTaskLocation[] = [];
    for (const root of this.roots) for (const id of (await this.names(root.key, "sessions")).filter(name => ID.test(name)).sort()) {
      const revisions = this.revisionNames(await this.names(root.key, `sessions/${id}`), `sessions/${id}`, []);
      if (revisions.length) result.push({ rootKey: root.key, sessionId: id, revisions });
    }
    return result;
  }
  private requireId(id: string): void { if (!ID.test(id)) throw new LegacyUnsafePathError(id); }
  private async blob(key: string, prefix: string, id: string, ref: unknown, limits: LegacyReadLimit[], readContext: ReadContext): Promise<BlobRead | null> {
    if (!object(ref) || ref.schemaVersion !== "v4-blob-ref-v1" || typeof ref.sha256 !== "string" || !SHA.test(ref.sha256)
      || !Number.isSafeInteger(ref.byteLength) || (ref.byteLength as number) < 0) {
      limit(limits, "blob", `${prefix}/${id}`, "Invalid blob reference; its stored value is retained."); return null;
    }
    const relative = `${prefix}/${id}/${ref.sha256}.blob`, cacheKey = `${key}/${relative}`;
    // Fault-injected reads retain their original invocation/I/O semantics (including changes made by that hook).
    const cached = this.options.beforeRead ? undefined : readContext.blobs.get(cacheKey);
    const bytes = cached?.bytes ?? await this.optional(key, relative, limits), sha256 = cached?.sha256 ?? (bytes ? legacySha256(bytes) : null);
    if (bytes && !this.options.beforeRead && !cached) readContext.blobs.set(cacheKey, { bytes, sha256: sha256! });
    // Each claim/reference still checks its own length and digest, in the same order, even when bytes are shared.
    if (bytes && (bytes.length !== ref.byteLength || sha256 !== ref.sha256)) limit(limits, "blob", relative, "Blob length or SHA256 disagrees with its reference; original bytes retained.");
    return bytes ? { bytes, sha256: sha256! } : null;
  }
  private async hydrate(key: string, id: string, wire: LegacyObject, limits: LegacyReadLimit[], readContext: ReadContext,
    artifactBlobDigests: Map<number, string>, snapshotInputs: SnapshotInputs): Promise<LegacyObject> {
    const session = structuredClone(wire), descriptor = session.__v4CompactStorage;
    if (!Object.hasOwn(session, "__v4CompactStorage")) { snapshotInputs.complete = true; return session; }
    if (!object(descriptor) || descriptor.schemaVersion !== "v4-compact-session-wire-v1" || !Array.isArray(descriptor.slots)) {
      limit(limits, "compact", `sessions/${id}`, "Invalid compact descriptor; no inline fallback was invented."); return session;
    }
    const artifacts = array(session.artifacts), attempts = array(session.attempts), slots = descriptor.slots;
    const expected = artifacts.length + attempts.reduce<number>((sum, item) => sum + (object(item) && item.response !== null ? 1 : 0) + (object(item) && item.preparedInput !== undefined ? 1 : 0), 0);
    let identityComplete = slots.length === expected && Object.keys(descriptor).sort().join(",") === "schemaVersion,slots";
    if (!identityComplete) limit(limits, "compact", `sessions/${id}`, "Compact payload inventory or descriptor keys disagree with stored slots.");
    const seen = new Set<string>();
    let complete = true;
    for (const [number, candidate] of slots.entries()) {
      if (!object(candidate) || !Number.isSafeInteger(candidate.index) || (candidate.index as number) < 0) { limit(limits, "compact", `sessions/${id}`, `Invalid compact slot ${number}.`); complete = false; continue; }
      const index = candidate.index as number, slotKey = `${candidate.kind}:${index}`;
      if (Object.keys(candidate).sort().join(",") !== "blob,index,kind") { identityComplete = false; limit(limits, "compact", `sessions/${id}`, `Compact slot ${number} has unexpected descriptor keys.`); }
      if (seen.has(slotKey)) { limit(limits, "compact", `sessions/${id}`, `Duplicate compact slot ${number}; no second replacement.`); complete = false; continue; }
      seen.add(slotKey);
      const artifact = artifacts[index], attempt = attempts[index];
      const marker = (value: unknown) => object(value) && Object.keys(value).length === 1 && value.__v4BlobSlot === number;
      const valid = candidate.kind === "artifact_content" ? object(artifact) && marker(artifact.content)
        : candidate.kind === "attempt_response" ? object(attempt) && attempt.response === `v4-blob-slot:${number}`
          : candidate.kind === "attempt_prepared_input" ? object(attempt) && marker(attempt.preparedInput) : false;
      if (!valid) { limit(limits, "compact", `sessions/${id}`, `Compact slot ${number} does not match its encoded position.`); complete = false; continue; }
      const blob = await this.blob(key, "blobs", id, candidate.blob, limits, readContext);
      if (!blob) { complete = false; continue; }
      try {
        const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(blob.bytes));
        if (candidate.kind === "attempt_response") { if (typeof value !== "string") throw new Error("Response blob is not a string."); (attempt as LegacyObject).response = value; }
        else {
          if (!object(value)) throw new Error("Payload blob is not an object.");
          (candidate.kind === "artifact_content" ? artifact as LegacyObject : attempt as LegacyObject)[candidate.kind === "artifact_content" ? "content" : "preparedInput"] = value;
          if (candidate.kind === "artifact_content" && !this.options.beforeRead) artifactBlobDigests.set(index, blob.sha256);
        }
        snapshotInputs.slots.push(`${number}:${blob.sha256}`);
      } catch (error) { limit(limits, "compact", `blobs/${id}/${String(object(candidate.blob) ? candidate.blob.sha256 : "")}.blob`, message(error)); complete = false; }
    }
    if (complete) delete session.__v4CompactStorage;
    snapshotInputs.complete = complete && identityComplete;
    return session;
  }
  private async verifyClaims(key: string, prefix: string, id: string, refs: LegacyObject[], limits: LegacyReadLimit[], readContext: ReadContext): Promise<void> {
    const relative = `${prefix}/${id}`, names = await this.names(key, relative);
    const claims = names.filter(name => CLAIM.test(name)).sort((a, b) => Number(a.slice(6, -5)) - Number(b.slice(6, -5)));
    let previous: string | null = null;
    const claimed = new Map<string, number>();
    for (const name of names) if (name.startsWith("claim-") && !CLAIM.test(name)) limit(limits, "blob_claim", `${relative}/${name}`, "Malformed blob claim filename.");
    for (const [index, name] of claims.entries()) {
      const bytes = await this.optional(key, `${relative}/${name}`, limits);
      if (!bytes) continue;
      const claim = parsed(bytes, `${relative}/${name}`, limits);
      if (!claim) continue;
      if (name !== `claim-${index}.json` || claim.schemaVersion !== "v4-blob-quota-v1" || claim.sessionId !== id || claim.index !== index || claim.previousSha256 !== previous
        || Object.keys(claim).sort().join(",") !== "blob,index,previousSha256,schemaVersion,sessionId") limit(limits, "blob_claim", `${relative}/${name}`, "Blob claim identity or chain disagrees with storage.");
      previous = legacySha256(bytes);
      if (object(claim.blob) && typeof claim.blob.sha256 === "string") {
        if (claimed.has(claim.blob.sha256)) limit(limits, "blob_claim", `${relative}/${name}`, "Duplicate blob claim.");
        claimed.set(claim.blob.sha256, claim.blob.byteLength as number);
        await this.blob(key, prefix, id, claim.blob, limits, readContext);
      }
    }
    const checked = new Set<string>();
    for (const ref of refs) {
      if (typeof ref.sha256 !== "string" || checked.has(`${ref.sha256}:${ref.byteLength}`)) continue;
      checked.add(`${ref.sha256}:${ref.byteLength}`);
      if (claimed.get(ref.sha256) !== ref.byteLength) limit(limits, "blob_claim", relative, `Referenced blob ${ref.sha256} has no matching claim.`);
      await this.blob(key, prefix, id, ref, limits, readContext);
    }
  }
  async readProject(key: string, id: string, revision?: number): Promise<LegacyProjectRead | null> {
    return this.readProjectWithContext(key, id, revision, context());
  }
  private async readProjectWithContext(key: string, id: string, revision: number | undefined, readContext: ReadContext): Promise<LegacyProjectRead | null> {
    this.requireId(id);
    const limits: LegacyReadLimit[] = [], directory = `projects/records/${id}`;
    const revisions = this.revisionNames(await this.names(key, directory), directory, limits);
    if (!revisions.length && revision === undefined) return null;
    const selected = revision ?? revisions.at(-1)!;
    if (!Number.isSafeInteger(selected) || selected < 0) throw new TypeError("A historical project revision must be a non-negative integer.");
    let previous: string | null = null, project: LegacyObject | null = null, wireBytes: Buffer = Buffer.alloc(0);
    const refs: LegacyObject[] = [];
    for (const [index, number] of revisions.filter(number => number <= selected).entries()) {
      const relative = `${directory}/revision-${number}.json`, bytes = await this.optional(key, relative, limits);
      if (number !== index) limit(limits, "project_chain", relative, `Project revision journal has a gap before revision ${number}.`);
      if (!bytes) { project = null; continue; }
      const record = parsed(bytes, relative, limits);
      if (number === selected) wireBytes = bytes;
      project = record && object(record.project) ? record.project : null;
      if (!record || !project) continue;
      if (Object.keys(record).sort().join(",") !== "previous,project,sha256" || record.previous !== previous
        || record.sha256 !== legacySha256(JSON.stringify({ project, previous: record.previous })) || project.id !== id || project.revision !== number || project.schemaVersion !== "v4-workspace-project-v1") limit(limits, "project_chain", relative, "Project envelope, payload or revision chain disagrees with storage.");
      previous = text(record.sha256); refsIn(project, refs);
    }
    if (!revisions.includes(selected)) { project = null; limit(limits, "missing_file", `${directory}/revision-${selected}.json`, "The requested historical project revision is not committed."); }
    await this.verifyClaims(key, "projects/blobs", id, refs, limits, readContext);
    return { project, revision: selected, wireBytes, wireSha256: legacySha256(wireBytes), limits };
  }
  /**
   * Explicit finite scan: each read still gets fresh bytes, paths, claims and errors.
   * Only pure digests of freshly observed equal blob or complete snapshot inputs are shared. Hooks
   * use the unchanged unshared path. active is a lifetime flag, not a read status.
   */
  async withCanonicalDerivations<T>(operation: () => Promise<T>): Promise<T> {
    if (this.options.beforeRead) return operation();
    const memo = derivations();
    return this.canonicalScope.run(memo, async () => {
      try { return await operation(); }
      finally { closeDerivations(memo); }
    });
  }
  async read(key: string, id: string, revision?: number): Promise<LegacyTaskRead | null> {
    const scoped = this.canonicalScope.getStore();
    const readContext = context(scoped?.active ? scoped : undefined);
    try { return await this.readTask(key, id, revision, new Set(), readContext); }
    finally { if (readContext.canonical !== scoped) closeDerivations(readContext.canonical); }
  }
  private async readTask(key: string, id: string, revision: number | undefined, visiting: Set<string>, readContext: ReadContext): Promise<LegacyTaskRead | null> {
    this.requireId(id);
    const root = this.root(key), limits: LegacyReadLimit[] = [], directory = `sessions/${id}`;
    const revisions = this.revisionNames(await this.names(key, directory), directory, limits);
    if (!revisions.length && revision === undefined) return null;
    const selected = revision ?? revisions.at(-1)!;
    if (!Number.isSafeInteger(selected) || selected < 0) throw new TypeError("A historical revision must be a non-negative integer.");
    const visit = `${key}/${id}@${selected}`;
    if (visiting.has(visit)) return null;
    visiting.add(visit);
    let previous: string | null = null, wire: LegacyObject | null = null, envelope: LegacyObject | null = null, wireBytes: Buffer = Buffer.alloc(0);
    const refs: LegacyObject[] = [];
    for (const [index, number] of revisions.filter(number => number <= selected).entries()) {
      const relative = `${directory}/revision-${number}.json`, bytes = await this.optional(key, relative, limits);
      if (number !== index) limit(limits, "revision_chain", relative, `Session revision journal has a gap before revision ${number}.`);
      if (!bytes) { if (number === selected) wire = null; continue; }
      const record = parsed(bytes, relative, limits);
      if (number === selected) { wireBytes = bytes; envelope = record; wire = record && object(record.session) ? record.session : null; }
      if (!record) continue;
      if (record.schemaVersion !== "autophysicist-v4-session-revision-v1" || record.sessionId !== id || record.revision !== number || record.previousSha256 !== previous
        || !object(record.session) || record.session.id !== id || record.session.revision !== number || record.payloadSha256 !== legacySha256(JSON.stringify(record.session))) limit(limits, "envelope", relative, "Session envelope, payload SHA256 or revision chain disagrees with storage.");
      previous = text(record.payloadSha256);
      if (object(record.session) && object(record.session.__v4CompactStorage)) for (const slot of array(record.session.__v4CompactStorage.slots)) if (object(slot) && object(slot.blob)) refs.push(slot.blob);
    }
    if (!revisions.includes(selected)) limit(limits, "missing_file", `${directory}/revision-${selected}.json`, "The requested historical session revision is not committed.");
    // Original array indices bind each artifact only to its own successful compact slot.
    const artifactBlobDigests = new Map<number, string>();
    const snapshotInputs: SnapshotInputs = { complete: false, slots: [] };
    const session = wire ? await this.hydrate(key, id, wire, limits, readContext, artifactBlobDigests, snapshotInputs) : null;
    await this.verifyClaims(key, "blobs", id, refs, limits, readContext);
    const artifacts: LegacyArtifactCheck[] = [];
    for (const [index, artifact] of array(session?.artifacts).entries()) {
      if (!object(artifact)) continue;
      const actualBlobSha256 = this.options.beforeRead ? undefined : artifactBlobDigests.get(index);
      const canonicalSha256 = canonicalDigest(artifact.content, actualBlobSha256, readContext.canonical), recordedSha256 = text(artifact.sha256);
      const matches = recordedSha256 === null ? null : recordedSha256 === canonicalSha256;
      if (matches === false) limit(limits, "artifact_sha", `${directory}#${text(artifact.id) ?? "artifact"}`, "Artifact canonical SHA256 disagrees with its stored digest; original content retained.");
      artifacts.push({ id: text(artifact.id), stageId: text(artifact.stageId), recordedSha256, canonicalSha256, matches });
    }
    const lineage: LegacyLineageLink[] = [];
    for (const kind of ["forkedFrom", "linkedContinuation"] as const) {
      const link = session?.[kind];
      if (!object(link)) continue;
      if (typeof link.sourceSessionId !== "string" || !ID.test(link.sourceSessionId) || !Number.isSafeInteger(link.sourceRevision) || (link.sourceRevision as number) < 0) { limit(limits, "fork_snapshot", `${directory}#${kind}`, "Historical source identity or revision is invalid; stored link retained."); continue; }
      const source = await this.readTask(key, link.sourceSessionId, link.sourceRevision as number, visiting, readContext);
      const actual = source?.source.snapshotSha256 ?? null;
      const matches = actual !== null && actual === link.sourceSnapshotSha256;
      lineage.push({ kind, sourceSessionId: link.sourceSessionId, sourceRevision: link.sourceRevision as number, recordedSnapshotSha256: text(link.sourceSnapshotSha256), snapshotSha256: actual, matches });
      if (!matches) limit(limits, "fork_snapshot", `${directory}#${kind}`, "Source snapshot is missing, cyclic or disagrees with its pinned SHA256; stored link retained.");
      if (source) limits.push(...source.limits.map(item => ({ ...item, path: `lineage/${link.sourceSessionId}@${link.sourceRevision}/${item.path}` })));
      const inherited = array(link.inheritedArtifacts).filter(object), own = array(session?.artifacts).filter(object), sourceArtifacts = array(source?.session?.artifacts).filter(object);
      if (!inherited.every((artifact, index) => own[index]?.id === artifact.id && own[index]?.sha256 === artifact.sha256 && sourceArtifacts.some(item => item.id === artifact.id && item.sha256 === artifact.sha256))) limit(limits, "fork_snapshot", `${directory}#${kind}`, "Inherited artifact prefix disagrees with the pinned source snapshot.");
      if (kind === "forkedFrom" && source?.session && (source.session.status !== link.sourceStatus || (object(source.session.terminal) ? source.session.terminal.kind : null) !== link.sourceTerminalKind
        || source.session.totalRequests !== link.sourceTotalRequests || array(source.session.attempts).length !== link.sourceAttemptCount)) limit(limits, "fork_snapshot", `${directory}#${kind}`, "Historical source scalars disagree with the pinned snapshot.");
      if (kind === "linkedContinuation" && source?.session && (!object(source.session.terminal) || legacySha256(String(source.session.terminal.reportText ?? "")) !== link.sourceFinalReportSha256)) limit(limits, "fork_snapshot", `${directory}#${kind}`, "Historical final report digest disagrees with its pinned source.");
    }
    const project = await this.readProjectWithContext(key, id, undefined, readContext);
    if (project) limits.push(...project.limits);
    const originalErrors = [session?.error, project?.project?.error].filter((item): item is string => typeof item === "string");
    visiting.delete(visit);
    const wireSha256 = legacySha256(wireBytes);
    return { storageReadOnly: true, source: { rootKey: key, sessionId: id, revision: selected, wireSha256, payloadSha256: text(envelope?.payloadSha256), snapshotSha256: session ? snapshotDigest(session, this.options.beforeRead ? undefined : wireSha256, snapshotInputs, readContext.canonical) : null, rootSnapshotSha256: root.snapshotSha256 ?? null },
      wire, wireBytes, session, project, artifacts, lineage, limits, originalErrors };
  }
}
