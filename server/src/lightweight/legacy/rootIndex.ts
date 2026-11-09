// A mechanical frozen index in a NEW lightweight root. Historical roots are read only.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { LegacyTaskReader, legacyRootRegistrySha256, legacySha256, type LegacyReadLimit, type LegacyTaskRead } from "./taskReader.js";

export interface LegacySessionSummary {
  id: string; title: string; revision: number; status: "ready" | "running" | "paused" | "terminal";
  stageId: string; createdAt: number; lastObservedAt: number;
  totalRequests: number; artifactCount: number;
  terminalKind: "manuscript_candidate" | "evidence_insufficient" | "invalid_premise" | "technical_stop" | "cancelled" | null;
}
export interface LegacySessionDisplay {
  id: string | null; title: string | null; revision: number | null; status: LegacySessionSummary["status"] | null;
  stageId: string | null; createdAt: number | null; lastObservedAt: number | null;
  totalRequests: number | null; artifactCount: number | null; terminalKind: LegacySessionSummary["terminalKind"];
  titleSource: "session" | "project" | "record_identifier"; savedArchive?: unknown;
}

export interface LegacyRootIndex {
  schemaVersion: 1; kind: "legacy-storage-index";
  roots: { key: string; snapshotSha256: string | null }[];
  /** Older unbound indexes remain readable; prepared startup requires this actual registry binding. */
  registrySha256?: string;
  sessions: { rootKey: string; sessionId: string; revision: number; wireSha256: string; payloadSha256: string | null; snapshotSha256: string | null;
    artifactCount: number; canonicalMatches: number; limits: LegacyReadLimit[];
    /** Older frozen indexes have no display projection; readers must not invent one. */
    summary?: LegacySessionSummary | null; display?: LegacySessionDisplay; archived?: boolean }[];
}
export interface LegacyIndexWriteOptions {
  /** before/after the synced temporary file, then before/after rename (failure/crash injection). */
  beforeStep?: (step: "temporary" | "synced" | "rename" | "published") => void | Promise<void>;
}
const native = (value: string) => process.platform === "win32" ? path.toNamespacedPath(value) : value;
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const nonempty = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const counter = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const timestamp = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const statuses: readonly unknown[] = ["ready", "running", "paused", "terminal"];
const terminalKinds: readonly unknown[] = ["manuscript_candidate", "evidence_insufficient", "invalid_premise", "technical_stop", "cancelled"];
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
/** Original storage scalars only: this does not decide acceptance, infer a stage, or summarize research. */
export function legacyIndexMetadata(read: LegacyTaskRead): { summary: LegacySessionSummary | null; display: LegacySessionDisplay; archived?: boolean; limits: LegacyReadLimit[] } {
  const session = read.session, project = read.project?.project, limits: LegacyReadLimit[] = [];
  const field = <T>(name: string, valid: (value: unknown) => value is T): T | null => {
    const value = session?.[name];
    if (valid(value)) return value;
    limits.push({ kind: "display_metadata", path: `sessions/${read.source.sessionId}#${name}`, message: "The stored display field is absent or invalid; no value was inferred." });
    return null;
  };
  const id = field("id", (value): value is string => nonempty(value) && value === read.source.sessionId);
  const revision = field("revision", (value): value is number => counter(value) && value === read.source.revision);
  const title = field("title", nonempty);
  const titleSource = title !== null ? "session" : nonempty(project?.title) ? "project" : "record_identifier";
  // The identifier fallback is an explicitly labelled list label, never a purported scientific title.
  const listTitle = title ?? (titleSource === "project" ? project!.title as string : read.source.sessionId);
  const status = field("status", (value): value is LegacySessionSummary["status"] => statuses.includes(value));
  const stageId = field("stageId", nonempty);
  const createdAt = field("createdAt", timestamp), lastObservedAt = field("lastObservedAt", timestamp), totalRequests = field("totalRequests", counter);
  const artifactCount = field("artifacts", (value): value is unknown[] => Array.isArray(value))?.length ?? null;
  const terminal = session?.terminal;
  const terminalValid = terminal === null || object(terminal) && terminalKinds.includes(terminal.kind);
  const terminalKind = terminalValid && object(terminal) ? terminal.kind as NonNullable<LegacySessionSummary["terminalKind"]> : null;
  if (!terminalValid || (status === "terminal") !== object(terminal)) limits.push({ kind: "display_metadata", path: `sessions/${read.source.sessionId}#terminal`, message: "The stored terminal metadata is absent, invalid or disagrees with the stored status; no outcome was inferred." });
  const display: LegacySessionDisplay = { id, title, revision, status, stageId, createdAt, lastObservedAt, totalRequests, artifactCount, terminalKind, titleSource };
  if (session && Object.hasOwn(session, "savedArchive")) display.savedArchive = session.savedArchive;
  else if (project && Object.hasOwn(project, "savedArchive")) display.savedArchive = project.savedArchive;
  const archivedValue = session && Object.hasOwn(session, "archived") ? session.archived : project?.archived;
  const archived = typeof archivedValue === "boolean" ? archivedValue : undefined;
  if (archivedValue !== undefined && archived === undefined) limits.push({ kind: "display_metadata", path: `sessions/${read.source.sessionId}#archived`, message: "The stored archive field is not a boolean; no archive state was inferred." });
  const summary: LegacySessionSummary | null = id !== null && revision !== null && status !== null && stageId !== null
    && createdAt !== null && lastObservedAt !== null && totalRequests !== null && artifactCount !== null && terminalValid
    && (status === "terminal") === object(terminal)
    ? { id, title: listTitle, revision, status, stageId, createdAt, lastObservedAt, totalRequests, artifactCount, terminalKind } : null;
  return { summary, display, ...(archived === undefined ? {} : { archived }), limits };
}
export async function buildLegacyRootIndex(reader: LegacyTaskReader): Promise<LegacyRootIndex> {
  const sessions: LegacyRootIndex["sessions"] = [];
  await reader.withCanonicalDerivations(async () => {
    for (const location of await reader.list()) {
      const read = await reader.read(location.rootKey, location.sessionId, location.revisions.at(-1));
      if (!read) continue;
      const metadata = legacyIndexMetadata(read);
      sessions.push({ ...read.source, ...metadata, artifactCount: read.artifacts.length, canonicalMatches: read.artifacts.filter(item => item.matches === true).length, limits: [...read.limits, ...metadata.limits] });
    }
  });
  sessions.sort((a, b) => a.rootKey.localeCompare(b.rootKey) || a.sessionId.localeCompare(b.sessionId));
  return { schemaVersion: 1, kind: "legacy-storage-index", roots: reader.roots.map(root => ({ key: root.key, snapshotSha256: root.snapshotSha256 ?? null })).sort((a, b) => a.key.localeCompare(b.key)),
    sessions, registrySha256: legacyRootRegistrySha256(reader.roots) };
}
/** Rebuilding produces identical bytes: no current timestamp or random identity enters the index. */
export const legacyRootIndexBytes = (index: LegacyRootIndex): Buffer => Buffer.from(`${JSON.stringify(index, null, 2)}\n`);
export const legacyRootIndexSha256 = (index: LegacyRootIndex): string => legacySha256(legacyRootIndexBytes(index));
async function plainDirectory(directory: string, create: boolean): Promise<void> {
  const resolved = path.resolve(directory), parent = path.dirname(resolved);
  // A Windows drive root is already the filesystem anchor; namespace lstat/mkdir of it is not portable.
  if (parent === resolved) return;
  if (parent !== resolved) await plainDirectory(parent, create);
  const stat = await fs.lstat(native(resolved)).catch(async error => {
    if (!create || !missing(error)) throw error;
    await fs.mkdir(native(resolved)).catch(failure => { if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure; });
    return fs.lstat(native(resolved));
  });
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("A legacy index directory must be a plain directory.");
  const clean = (value: string) => path.resolve(value.replace(/^\\\\\?\\/, "")).toLowerCase();
  if (clean(await fs.realpath(native(resolved))) !== clean(resolved)) throw new Error("A legacy index directory cannot cross a link or junction.");
}
/** The destination is explicit; the caller supplies its historical roots so overwriting one is refused. */
export async function writeLegacyRootIndex(newRoot: string, index: LegacyRootIndex, options: LegacyIndexWriteOptions & { historicalRoots: readonly string[] }): Promise<{ path: string; sha256: string }> {
  if (!path.isAbsolute(newRoot)) throw new TypeError("An absolute new index root is required.");
  const root = path.resolve(newRoot), low = (value: string) => path.resolve(value).toLowerCase();
  for (const oldRoot of options.historicalRoots) if (low(root) === low(oldRoot) || low(root).startsWith(`${low(oldRoot)}${path.sep}`)) throw new Error("The frozen index cannot be written inside a historical root.");
  await plainDirectory(root, true);
  const target = path.join(root, "index.json"), temporary = path.join(root, `.pending-legacy-index-${randomUUID()}`);
  // Left temporary files are ignored. A failure never removes a historical tree
  // or an index that has already been published.
  await options.beforeStep?.("temporary");
  const handle = await fs.open(native(temporary), "wx", 0o600);
  try { await handle.writeFile(legacyRootIndexBytes(index)); await handle.sync(); } finally { await handle.close(); }
  await options.beforeStep?.("synced");
  await plainDirectory(root, false);
  const targetStat = await fs.lstat(native(target)).catch(error => { if (missing(error)) return null; throw error; });
  if (targetStat && (!targetStat.isFile() || targetStat.isSymbolicLink())) throw new Error("A frozen index must replace only a plain file.");
  await options.beforeStep?.("rename");
  await fs.rename(native(temporary), native(target));
  await options.beforeStep?.("published");
  return { path: target, sha256: legacyRootIndexSha256(index) };
}
export async function readLegacyRootIndex(newRoot: string, options: { expectedSha256?: string } = {}): Promise<LegacyRootIndex | null> {
  if (!path.isAbsolute(newRoot)) throw new TypeError("An absolute new index root is required.");
  if (options.expectedSha256 !== undefined && !/^[a-f0-9]{64}$/.test(options.expectedSha256)) throw new TypeError("A prepared legacy index SHA-256 must be a lowercase digest.");
  try { await plainDirectory(newRoot, false); } catch (error) { if (missing(error)) return null; throw error; }
  const target = path.join(path.resolve(newRoot), "index.json");
  const stat = await fs.lstat(native(target)).catch(error => { if (missing(error)) return null; throw error; });
  if (!stat) return null;
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("A frozen index must be a plain file.");
  const bytes = await fs.readFile(native(target));
  if (options.expectedSha256 !== undefined && legacySha256(bytes) !== options.expectedSha256) throw new Error("The prepared legacy index bytes do not match their bound SHA-256; no index was rebuilt.");
  const value: unknown = JSON.parse(bytes.toString("utf8"));
  if (!validIndex(value)) throw new Error("The frozen index has an unknown or damaged storage format.");
  return value;
}

// Directory representation only: no stored scientific response is parsed or repaired.
// Validate before optional-index consumers access nested identities or list scalars.
function validIndex(value: unknown): value is LegacyRootIndex {
  if (!object(value) || value.schemaVersion !== 1 || value.kind !== "legacy-storage-index" || !Array.isArray(value.roots) || !Array.isArray(value.sessions)) return false;
  if (Object.hasOwn(value, "registrySha256") && (typeof value.registrySha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.registrySha256))) return false;
  const digest = (item: unknown) => item === null || typeof item === "string" && /^[a-f0-9]{64}$/.test(item);
  const identity = (item: unknown): item is string => typeof item === "string" && /^[A-Za-z0-9_-]+$/.test(item);
  const roots = new Set<string>();
  for (const root of value.roots) {
    if (!object(root) || !identity(root.key) || roots.has(root.key) || !digest(root.snapshotSha256)) return false;
    roots.add(root.key);
  }
  const seen = new Set<string>();
  for (const item of value.sessions) {
    if (!object(item) || !identity(item.rootKey) || !roots.has(item.rootKey) || !identity(item.sessionId) || !counter(item.revision)
      || typeof item.wireSha256 !== "string" || !/^[a-f0-9]{64}$/.test(item.wireSha256) || !digest(item.payloadSha256) || !digest(item.snapshotSha256)
      || !counter(item.artifactCount) || !counter(item.canonicalMatches) || !Array.isArray(item.limits)
      || !item.limits.every(limit => object(limit) && nonempty(limit.kind) && typeof limit.path === "string" && typeof limit.message === "string")) return false;
    const key = `${item.rootKey}/${item.sessionId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (Object.hasOwn(item, "archived") && typeof item.archived !== "boolean") return false;
    if (item.summary !== undefined && item.summary !== null) {
      const summary = item.summary;
      if (!object(summary) || summary.id !== item.sessionId || summary.revision !== item.revision || !nonempty(summary.title)
        || !statuses.includes(summary.status) || !nonempty(summary.stageId) || !timestamp(summary.createdAt) || !timestamp(summary.lastObservedAt)
        || !counter(summary.totalRequests) || !counter(summary.artifactCount)
        || !(summary.terminalKind === null || terminalKinds.includes(summary.terminalKind))) return false;
    }
    if (item.display !== undefined) {
      const display = item.display;
      if (!object(display) || !(display.id === null || display.id === item.sessionId) || !(display.revision === null || display.revision === item.revision)
        || !(display.title === null || nonempty(display.title)) || !(display.status === null || statuses.includes(display.status))
        || !(display.stageId === null || nonempty(display.stageId)) || !(display.createdAt === null || timestamp(display.createdAt))
        || !(display.lastObservedAt === null || timestamp(display.lastObservedAt)) || !(display.totalRequests === null || counter(display.totalRequests))
        || !(display.artifactCount === null || counter(display.artifactCount)) || !(display.terminalKind === null || terminalKinds.includes(display.terminalKind))
        || !["session", "project", "record_identifier"].includes(display.titleSource as string)) return false;
    }
  }
  return true;
}
