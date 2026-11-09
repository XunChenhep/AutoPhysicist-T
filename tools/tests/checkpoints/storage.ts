import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { V4SessionStore } from "../../../server/src/v4/sessionStore.js";
import { CompactSessionStore } from "../../../server/src/v4/compactSessionStore.js";
import { V4BlobStore, V4_BLOB_DEFAULT_LIMITS, validateV4BlobRef, type V4BlobRef } from "../../../server/src/v4/blobStore.js";
import { requireSafeSessionId } from "../../../server/src/services/sessionIdentity.js";
import type { V4Session, V4Store } from "../../../server/src/v4/types.js";

export const CHECKPOINT_SCHEMA = "v4-checkpoint-lab-v1";
export const CHECKPOINT_NOTICE = "Session journal and blob storage only: external execution files, project metadata and UI state are not included. Restoring never starts a provider, resumes a request, or renews request budgets or deadlines.";
export const QUOTA_NOTICE = "All blob claims and charged payloads are retained at capture time. Claims have no timestamp or session-revision binding: historical storage quota cannot be reconstructed. Later payloads are storage evidence only and must never be exposed to a blind author.";
const SHA = /^[a-f0-9]{64}$/;
const REV = /^revision-(0|[1-9]\d*)\.json$/;
const CLAIM = /^claim-(0|[1-9]\d*)\.json$/;
const BLOB = /^([a-f0-9]{64})\.blob$/;
const MAX_REV = 10_000;
const MAX_FILES = MAX_REV + V4_BLOB_DEFAULT_LIMITS.maxSessionBlobs * 2;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_BYTES = 512 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const PROJECT_LAB = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)), "output", "checkpoint-lab");
const hash = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const jsonHash = (value: unknown) => hash(JSON.stringify(value));
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const norm = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
const same = (a: string, b: string) => norm(a) === norm(b);
const inside = (root: string, target: string) => same(root, target) || (!path.relative(root, target).startsWith("..") && !path.isAbsolute(path.relative(root, target)));
function fail(message: string): never { throw new Error(`Checkpoint integrity: ${message}`); }
function absolute(value: string): string {
  if (typeof value !== "string" || !path.isAbsolute(value) || value.split(/[\\/]/).some(part => part === ".." || part === ".")) fail("explicit absolute paths without traversal are required");
  return path.resolve(value);
}
function sessionIdentity(id: string): string {
  requireSafeSessionId(id);
  if (!/^v4-[A-Za-z0-9]/.test(id)) fail("v4 session id required");
  return id;
}

/** Every existing ancestor is checked; Windows junctions count as links. */
async function directoryChain(directory: string, create = false): Promise<boolean> {
  const resolved = absolute(directory);
  const root = path.parse(resolved).root;
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      if (!missing(error)) throw error;
      if (!create) return false;
      try { await fs.mkdir(current); } catch (failure) { if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure; }
      stat = await fs.lstat(current);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink() || !same(await fs.realpath(current), current)) fail(`unsafe directory ${current}`);
  }
  return true;
}

/** Creation is restricted to the independent lab, or explicit test temporary roots. */
export async function safeLabRoot(labRoot: string, create = false): Promise<string> {
  const root = absolute(labRoot);
  const relative = path.relative(path.resolve(os.tmpdir()), root);
  const first = relative.split(path.sep)[0];
  const testRoot = !!relative && !relative.startsWith("..") && !path.isAbsolute(relative) && /^v4-checkpoint-test-[A-Za-z0-9_-]+$/.test(first);
  if (!inside(PROJECT_LAB, root) && !testRoot) fail("output must be under this project's output/checkpoint-lab or an explicit v4-checkpoint-test-* temporary root");
  await directoryChain(root, create);
  return root;
}

async function plainFile(filename: string, limit: number): Promise<Buffer> {
  await directoryChain(path.dirname(filename));
  const before = await fs.lstat(filename);
  if (!before.isFile() || before.isSymbolicLink() || before.size > limit || !same(await fs.realpath(filename), filename)) fail(`unsafe or oversized file ${filename}`);
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) fail("file identity changed during open");
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) fail("file truncated during read");
      offset += result.bytesRead;
    }
    const after = await handle.stat();
    const extra = await handle.read(Buffer.alloc(1), 0, 1, bytes.length);
    if (extra.bytesRead || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) fail("file changed during read");
    return bytes;
  } finally { await handle.close(); }
}

export interface CheckpointFile { path: string; sha256: string; byteLength: number }
export interface CheckpointBoundary {
  stageId: string; status: V4Session["status"]; totalRequests: number;
  activeAttemptId: string | null; activeCommandKey: string | null;
  pendingTool: V4Session["pendingWorkspaceTool"] | null; terminal: V4Session["terminal"];
  acceptedStageIds: string[]; kind: "accepted_boundary" | "prepared_or_failure" | "other";
}
export interface CheckpointManifest {
  schemaVersion: typeof CHECKPOINT_SCHEMA; id: string; label?: string;
  source: { sessionId: string; revision: number; latestRevision: number; sessionRoot: string; blobRoot: string; capturedAt: string; hydratedSha256: string };
  boundary: CheckpointBoundary; provenance: Record<string, unknown>;
  files: CheckpointFile[];
  storageQuota: { capturedAtRevision: number; claimCount: number; notice: string };
  notice: string;
}
type SourceOptions = { sessionRoot: string; blobRoot: string; sessionId: string };
type OwnedFile = CheckpointFile & { bytes: Buffer; sourcePath?: string };
type RevisionEnvelope = { schemaVersion: string; sessionId: string; revision: number; previousSha256: string | null; payloadSha256: string; session: V4Session };
function boundary(session: V4Session): CheckpointBoundary {
  const acceptedStageIds = Object.entries(session.stages).filter(([, state]) => state.status === "accepted").map(([id]) => id);
  const pending = !!session.activeAttemptId || !!session.activeCommandKey || !!session.pendingWorkspaceTool || session.commands.some(c => c.status === "running");
  const failure = !!session.terminal || session.status === "running" || pending || Object.values(session.stages).some(s => s.status === "failed")
    || session.attempts.some(a => a.status === "outcome_unknown" || a.status === "waiting_manual");
  return { stageId: session.stageId, status: session.status, totalRequests: session.totalRequests,
    activeAttemptId: session.activeAttemptId, activeCommandKey: session.activeCommandKey, pendingTool: structuredClone(session.pendingWorkspaceTool ?? null),
    terminal: structuredClone(session.terminal), acceptedStageIds,
    kind: failure ? "prepared_or_failure" : acceptedStageIds.length ? "accepted_boundary" : "other" };
}

async function inventory(options: SourceOptions): Promise<OwnedFile[]> {
  sessionIdentity(options.sessionId);
  const output: OwnedFile[] = [];
  let total = 0;
  for (const [kind, root] of [["sessions", options.sessionRoot], ["blobs", options.blobRoot]] as const) {
    absolute(root);
    const directory = path.join(root, options.sessionId);
    if (!await directoryChain(directory)) { if (kind === "sessions") fail("source session directory is missing"); continue; }
    const names = await fs.readdir(directory);
    if (names.length > (kind === "sessions" ? MAX_REV : V4_BLOB_DEFAULT_LIMITS.maxSessionBlobs * 2)) fail("source file count exceeds limit");
    for (const name of names.sort()) {
      const allowed = kind === "sessions" ? REV.test(name) : CLAIM.test(name) || BLOB.test(name);
      if (!allowed) fail(`unrecognized or unpublished source entry ${name}; a stable checkpoint is required`);
      const sourcePath = path.join(directory, name);
      const limit = kind === "sessions" ? MAX_FILE_BYTES : CLAIM.test(name) ? 4096 : V4_BLOB_DEFAULT_LIMITS.maxBlobBytes;
      const bytes = await plainFile(sourcePath, Math.min(limit, MAX_BYTES - total));
      total += bytes.length;
      output.push({ path: `${kind}/${options.sessionId}/${name}`, sha256: hash(bytes), byteLength: bytes.length, bytes, sourcePath });
    }
  }
  if (!output.some(file => file.path.startsWith("sessions/"))) fail("empty source session");
  return output.sort((a, b) => a.path.localeCompare(b.path));
}
function parse(bytes: Buffer): unknown { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
function unpack(files: OwnedFile[], id: string) {
  const revisions = files.filter(file => file.path.startsWith("sessions/")).sort((a, b) => Number(path.basename(a.path).match(REV)![1]) - Number(path.basename(b.path).match(REV)![1]));
  const records: RevisionEnvelope[] = [];
  for (const [index, file] of revisions.entries()) {
    const record = parse(file.bytes) as RevisionEnvelope;
    if (path.basename(file.path) !== `revision-${index}.json` || record.schemaVersion !== "autophysicist-v4-session-revision-v1" || record.sessionId !== id
      || record.revision !== index || record.session?.id !== id || record.session?.revision !== index
      || record.previousSha256 !== (records[index - 1]?.payloadSha256 ?? null) || record.payloadSha256 !== jsonHash(record.session)) fail("revision envelope or journal chain mismatch");
    records.push(record);
  }
  if (!records.length) fail("no committed revisions");
  const claims = files.filter(file => CLAIM.test(path.basename(file.path))).sort((a, b) => Number(path.basename(a.path).match(CLAIM)![1]) - Number(path.basename(b.path).match(CLAIM)![1]));
  if (claims.length > V4_BLOB_DEFAULT_LIMITS.maxSessionBlobs) fail("blob count quota exceeded");
  const refs = new Map<string, V4BlobRef>();
  let previous: string | null = null;
  let total = 0;
  for (const [index, file] of claims.entries()) {
    const claim = parse(file.bytes) as { schemaVersion: string; sessionId: string; index: number; previousSha256: string | null; blob: V4BlobRef };
    if (!claim || Object.keys(claim).sort().join() !== "blob,index,previousSha256,schemaVersion,sessionId" || path.basename(file.path) !== `claim-${index}.json`
      || claim.schemaVersion !== "v4-blob-quota-v1" || claim.sessionId !== id || claim.index !== index || claim.previousSha256 !== previous
      || !validateV4BlobRef(claim.blob) || refs.has(claim.blob.sha256) || claim.blob.byteLength > V4_BLOB_DEFAULT_LIMITS.maxBlobBytes) fail("invalid blob claim chain");
    refs.set(claim.blob.sha256, claim.blob); previous = file.sha256; total += claim.blob.byteLength;
  }
  if (total > V4_BLOB_DEFAULT_LIMITS.maxSessionBytes) fail("blob byte quota exceeded");
  const payloads = new Map<string, Buffer>();
  for (const file of files.filter(file => BLOB.test(path.basename(file.path)))) {
    const sha = path.basename(file.path).match(BLOB)![1];
    if (file.sha256 !== sha || refs.get(sha)?.byteLength !== file.byteLength) fail("corrupt or unclaimed blob");
    payloads.set(sha, file.bytes);
  }
  if (payloads.size !== refs.size) fail("a charged blob is missing");
  return { records, refs, payloads, claimCount: claims.length };
}

/** Snapshot-only adapter: CompactSessionStore performs its actual slot/JSON checks. */
class SnapshotBlobs extends V4BlobStore {
  constructor(private readonly id: string, private readonly snapshot: ReturnType<typeof unpack>) { super({ rootPath: path.resolve(os.tmpdir(), "checkpoint-read-only-adapter") }); }
  override async readMany(id: string, refs: readonly V4BlobRef[]): Promise<Buffer[]> {
    if (id !== this.id || refs.some(ref => !validateV4BlobRef(ref))) fail("invalid compact references");
    return refs.map(ref => {
      const bytes = this.snapshot.payloads.get(ref.sha256);
      if (!bytes || this.snapshot.refs.get(ref.sha256)?.byteLength !== ref.byteLength || bytes.length !== ref.byteLength || hash(bytes) !== ref.sha256) fail("compact payload missing or mismatched");
      return Buffer.from(bytes);
    });
  }
}
async function hydrate(snapshot: ReturnType<typeof unpack>, id: string, revision: number): Promise<V4Session> {
  const record = snapshot.records[revision];
  if (!record) fail("requested revision is absent");
  const forbidden = async (): Promise<never> => fail("read-only snapshot adapter cannot write");
  const store: V4Store = { rootPath: path.resolve(os.tmpdir()), read: async target => target === id ? structuredClone(record.session) : null, create: forbidden, commit: forbidden };
  const session = await new CompactSessionStore({ store, blobs: new SnapshotBlobs(id, snapshot) }).read(id);
  if (!session) fail("hydration failed");
  return session;
}
async function sourceSnapshot(options: SourceOptions) {
  const files = await inventory(options);
  const snapshot = unpack(files, options.sessionId);
  // Full production validation includes immutable policy/identity transitions.
  const latest = await new V4SessionStore(options.sessionRoot).read(options.sessionId);
  const head = snapshot.records.at(-1)!;
  if (!latest || latest.revision !== head.revision || jsonHash(latest) !== head.payloadSha256) fail("source head changed during validation");
  // Production BlobStore verifies the entire current claim chain and every charged blob.
  await new V4BlobStore({ rootPath: options.blobRoot }).readMany(options.sessionId, [...snapshot.refs.values()]);
  return { files, snapshot, latest };
}
async function unchanged(options: SourceOptions, files: OwnedFile[]): Promise<void> {
  const after = await inventory(options);
  const projection = (items: OwnedFile[]) => items.map(({ path: name, sha256, byteLength }) => ({ path: name, sha256, byteLength }));
  if (JSON.stringify(projection(after)) !== JSON.stringify(projection(files))) fail("source changed during capture; no checkpoint was published");
}
function withoutId(manifest: CheckpointManifest) { return Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== "id")); }

async function publish(filename: string, bytes: Buffer, deduplicate: boolean): Promise<void> {
  await directoryChain(path.dirname(filename), true);
  try {
    const existing = await plainFile(filename, Math.max(bytes.length, 1));
    if (deduplicate && existing.equals(bytes)) return;
    fail("refusing to overwrite an existing output");
  } catch (error) { if (!missing(error)) throw error; }
  const temporary = path.join(path.dirname(filename), `.pending-${randomUUID()}`);
  const handle = await fs.open(temporary, "wx", 0o600);
  try { try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    await directoryChain(path.dirname(filename));
    try { await fs.link(temporary, filename); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !deduplicate || !(await plainFile(filename, Math.max(bytes.length, 1))).equals(bytes)) throw error;
    }
  } finally { await fs.unlink(temporary); }
}

export async function captureCheckpoint(options: SourceOptions & { labRoot: string; revision?: number; label?: string; provenance?: Record<string, unknown> }): Promise<CheckpointManifest> {
  const root = await safeLabRoot(options.labRoot);
  const sessionRoot = absolute(options.sessionRoot), blobRoot = absolute(options.blobRoot);
  for (const sourceRoot of [sessionRoot, blobRoot]) {
    if (inside(sourceRoot, root)) fail("lab root must not be inside a source root");
    // A restored run is a valid new source in this same lab. Capture writes only
    // objects/manifests; it must never publish into, above, or below its source.
    for (const destination of [path.join(root, "objects"), path.join(root, "manifests")]) {
      if (inside(sourceRoot, destination) || inside(destination, sourceRoot)) fail("source overlaps a checkpoint publication directory");
    }
  }
  const captured = await sourceSnapshot(options);
  const revision = options.revision ?? captured.latest.revision;
  if (!Number.isSafeInteger(revision) || revision < 0 || revision > captured.latest.revision) fail("invalid capture revision");
  const session = await hydrate(captured.snapshot, options.sessionId, revision);
  if (options.label !== undefined && (typeof options.label !== "string" || options.label.length > 500)) fail("invalid label");
  const provenance = structuredClone(options.provenance ?? {});
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance) || Buffer.byteLength(JSON.stringify(provenance)) > 64 * 1024) fail("invalid or oversized provenance");
  const files = captured.files.filter(file => !file.path.startsWith("sessions/") || Number(path.basename(file.path).match(REV)![1]) <= revision);
  const body: Omit<CheckpointManifest, "id"> = { schemaVersion: CHECKPOINT_SCHEMA, ...(options.label === undefined ? {} : { label: options.label }),
    source: { sessionId: options.sessionId, revision, latestRevision: captured.latest.revision, sessionRoot, blobRoot, capturedAt: new Date().toISOString(), hydratedSha256: jsonHash(session) },
    boundary: boundary(session), provenance, files: files.map(({ path: name, sha256, byteLength }) => ({ path: name, sha256, byteLength })),
    storageQuota: { capturedAtRevision: captured.latest.revision, claimCount: captured.snapshot.claimCount, notice: QUOTA_NOTICE }, notice: CHECKPOINT_NOTICE };
  const manifest: CheckpointManifest = { ...body, id: jsonHash(body) };
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
  if (manifestBytes.length > MAX_MANIFEST_BYTES) fail("manifest exceeds limit");
  await safeLabRoot(root, true);
  for (const file of files) await publish(path.join(root, "objects", file.sha256), file.bytes, true);
  await unchanged(options, captured.files);
  await publish(path.join(root, "manifests", `${manifest.id}.json`), manifestBytes, false);
  return manifest;
}

async function verifiedBundle(labRoot: string, checkpointId: string) {
  const root = await safeLabRoot(labRoot);
  if (!SHA.test(checkpointId)) fail("invalid checkpoint id");
  const manifest = parse(await plainFile(path.join(root, "manifests", `${checkpointId}.json`), MAX_MANIFEST_BYTES)) as CheckpointManifest;
  if (!manifest || manifest.schemaVersion !== CHECKPOINT_SCHEMA || manifest.id !== checkpointId || jsonHash(withoutId(manifest)) !== checkpointId) fail("manifest identity mismatch");
  const source = manifest.source;
  sessionIdentity(source?.sessionId);
  if (!Number.isSafeInteger(source.revision) || source.revision < 0 || !Number.isSafeInteger(source.latestRevision) || source.latestRevision < source.revision || source.latestRevision >= MAX_REV
    || !SHA.test(source.hydratedSha256) || !Array.isArray(manifest.files) || manifest.files.length > MAX_FILES || manifest.storageQuota?.capturedAtRevision !== source.latestRevision
    || manifest.notice !== CHECKPOINT_NOTICE || manifest.storageQuota.notice !== QUOTA_NOTICE) fail("invalid manifest metadata");
  absolute(source.sessionRoot); absolute(source.blobRoot);
  const names = new Set<string>();
  const files: OwnedFile[] = [];
  let total = 0;
  for (const file of manifest.files) {
    if (!file || typeof file.path !== "string" || names.has(file.path) || !SHA.test(file.sha256) || !Number.isSafeInteger(file.byteLength) || file.byteLength < 0) fail("invalid file inventory");
    const parts = file.path.split("/");
    if (parts.length !== 3 || parts[1] !== source.sessionId || !((parts[0] === "sessions" && REV.test(parts[2])) || (parts[0] === "blobs" && (CLAIM.test(parts[2]) || BLOB.test(parts[2]))))) fail("unsafe manifest path");
    const limit = parts[0] === "sessions" ? MAX_FILE_BYTES : CLAIM.test(parts[2]) ? 4096 : V4_BLOB_DEFAULT_LIMITS.maxBlobBytes;
    total += file.byteLength;
    if (file.byteLength > limit || total > MAX_BYTES) fail("checkpoint exceeds size limit");
    const bytes = await plainFile(path.join(root, "objects", file.sha256), file.byteLength);
    if (bytes.length !== file.byteLength || hash(bytes) !== file.sha256) fail("CAS object hash or size mismatch");
    names.add(file.path); files.push({ ...file, bytes });
  }
  const snapshot = unpack(files, source.sessionId);
  if (snapshot.records.length !== source.revision + 1 || snapshot.claimCount !== manifest.storageQuota.claimCount) fail("journal or quota inventory does not match manifest");
  const hydrated = await hydrate(snapshot, source.sessionId, source.revision);
  if (jsonHash(hydrated) !== source.hydratedSha256 || jsonHash(boundary(hydrated)) !== jsonHash(manifest.boundary)) fail("hydrated session or boundary mismatch");
  return { root, manifest, files };
}

/** Read-only hash, chain, quota and Compact slot validation; restore also repeats production journal validation. */
export async function verifyCheckpoint(labRoot: string, checkpointId: string): Promise<CheckpointManifest> {
  return (await verifiedBundle(labRoot, checkpointId)).manifest;
}
export async function restoreCheckpoint(options: { labRoot: string; checkpointId: string; runId: string }): Promise<{ stateRoot: string; manifest: CheckpointManifest }> {
  requireSafeSessionId(options.runId);
  const { root, manifest, files } = await verifiedBundle(options.labRoot, options.checkpointId);
  const runs = path.join(root, "runs");
  await directoryChain(runs, true);
  const runRoot = path.join(runs, options.runId);
  await fs.mkdir(runRoot); // Exclusive: even an empty existing run must never be reused.
  await directoryChain(runRoot);
  const stateRoot = path.join(runRoot, "state");
  await directoryChain(stateRoot, true);
  for (const file of files) await publish(path.join(stateRoot, ...file.path.split("/")), file.bytes, false);
  const id = manifest.source.sessionId;
  const blobs = new V4BlobStore({ rootPath: path.join(stateRoot, "blobs") });
  const raw = new V4SessionStore(path.join(stateRoot, "sessions"));
  const restored = await new CompactSessionStore({ store: raw, blobs }).read(id);
  const snapshot = unpack(files, id);
  await blobs.readMany(id, [...snapshot.refs.values()]);
  if (!restored || restored.revision !== manifest.source.revision || jsonHash(restored) !== manifest.source.hydratedSha256) fail("restored production hydration differs from captured session");
  return { stateRoot, manifest };
}

export async function discoverCheckpoints(options: SourceOptions): Promise<Array<{ revision: number; latestRevision: number; hydratedSha256: string; boundary: CheckpointBoundary }>> {
  const captured = await sourceSnapshot(options);
  const candidates = [];
  for (const record of captured.snapshot.records) {
    const session = await hydrate(captured.snapshot, options.sessionId, record.revision);
    candidates.push({ revision: record.revision, latestRevision: captured.latest.revision, hydratedSha256: jsonHash(session), boundary: boundary(session) });
  }
  await unchanged(options, captured.files);
  return candidates;
}
