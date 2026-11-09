import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { WORKSPACE_ACQUISITION_ENABLED } from "../../../shared/workspace-acquisition-policy.mjs";
import type { AuthorProfile } from "../types.js";
import { requireV4BlobDirectory, validateV4BlobRef, V4BlobStore, type V4BlobRef } from "./blobStore.js";
import { V4StoreConflictError } from "./sessionStore.js";
import { SOURCE_PACKAGE_LIMITS, type SourcePackageInput } from "./sourcePackage.js";
import type { V4PendingWorkspaceTool } from "./types.js";
import { fullTextQueries } from "./workspaceToolRequests.js";
import { V4_STAGE_IDS } from "./contract.js";
import { FULL_TEXT_ACQUISITION_STAGES } from "./contributionEvidencePolicy.js";
import { MAXIMUM_RETRIEVAL_GRANTS, MAXIMUM_RETRIEVAL_OPERATIONS_PER_GRANT, preserveRetrievalLedger, validateRetrievalLedger, type V4WorkspaceRetrievalGrant } from "./retrievalIncrementLedger.js";
import { validDataSourceDiscoveryBinding } from "./dataSourceDiscovery.js";

export interface V4WorkspaceDraft {
  id: string; revision: number; createdAt: number; updatedAt: number; title: string; authors: AuthorProfile[]; archived: boolean;
  sourceFiles: Array<{ id: string; fileName: string; mediaType: string; rawBytes: number; rawSha256: string }>;
  messages: Array<{ id: string; content: string; createdAt: number }>;
}
export interface V4WorkspaceProject extends V4WorkspaceDraft {
  schemaVersion: "v4-workspace-project-v1"; sourceInput: V4BlobRef | null;
  acquisitionReceipt: V4BlobRef | null; preparedSeed?: V4BlobRef; selectedModelId: string | null; externalDataAcquisitionEnabled: boolean;
  retrievalClaims?: V4WorkspaceRetrievalClaim[];
  retrievalGrants?: V4WorkspaceRetrievalGrant[];
  executionConfig?: V4ProjectExecutionConfig;
  stopAfterStageId?: string;
  executionFence?: { rootPath: string; pythonExecutable: string; pinnedAt: number };
  workspacePath: string; error: string | null;
}
export interface V4WorkspaceRetrievalClaim {
  id: string; state: "claimed" | "recorded"; receipt?: V4BlobRef;
  /** Immutable pre-HTTP binding; serialized results are trusted only through this local journal. */
  workspaceTool?: V4PendingWorkspaceTool;
  sourceScopeSha256?: string;
  checkpointFingerprint?: string;
  /** Absence preserves the original four-operation accounting; explicit increments never rewrite old claims. */
  grantId?: string;
}
export interface V4ProjectExecutionConfig {
  schemaVersion: "v4-project-execution-config-v1";
  revision: number;
  pythonExecutable: string;
  interpreterSha256: string;
  workspacePath: string;
  rootPath: string;
  configuredAt: number;
  boundSessionRevision: number | null;
}
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const text = (value: unknown, limit: number, nonempty = true): value is string => typeof value === "string" && value.length <= limit
  && (!nonempty || Boolean(value.trim())) && ![...value].some(c => { const n = c.charCodeAt(0); return n < 32 && ![9, 10, 12, 13].includes(n) || n === 127; });
function validateProject(value: unknown): asserts value is V4WorkspaceProject {
  if (!plain(value) || Object.keys(value).some(key => !["schemaVersion", "id", "revision", "createdAt", "updatedAt", "title", "authors", "archived",
    "sourceFiles", "messages", "sourceInput", "acquisitionReceipt", "preparedSeed", "selectedModelId", "externalDataAcquisitionEnabled",
    "retrievalClaims", "retrievalGrants", "executionConfig", "executionFence", "stopAfterStageId", "workspacePath", "error"].includes(key))) throw new TypeError("Invalid project metadata shape.");
  if (value.stopAfterStageId !== undefined && !V4_STAGE_IDS.includes(value.stopAfterStageId as string)) throw new TypeError("Unknown project stage stop boundary.");
  requireV4ProjectId(value.id as string);
  if (value.schemaVersion !== "v4-workspace-project-v1" || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0
    || !Number.isSafeInteger(value.createdAt) || Number(value.createdAt) < 0 || !Number.isSafeInteger(value.updatedAt) || Number(value.updatedAt) < Number(value.createdAt)
    || !text(value.title, 500) || typeof value.archived !== "boolean" || typeof value.externalDataAcquisitionEnabled !== "boolean"
    || !text(value.workspacePath, 4096) || !path.isAbsolute(value.workspacePath)
    || value.selectedModelId !== null && !text(value.selectedModelId, 160)
    || value.error !== null && !text(value.error, 4000, false)
    || value.sourceInput !== null && !validateV4BlobRef(value.sourceInput)
    || value.acquisitionReceipt !== null && !validateV4BlobRef(value.acquisitionReceipt)
    || value.preparedSeed !== undefined && !validateV4BlobRef(value.preparedSeed)) throw new TypeError("Invalid bounded project metadata or blob reference.");
  if (!Array.isArray(value.authors) || value.authors.length > 50 || value.authors.some(author => !plain(author)
    || Object.keys(author).sort().join() !== "address,affiliation,email,fund,id,name,orcid"
    || !text(author.id, 160) || Object.values(author).some(item => !text(item, 2000, false)))
    || new Set(value.authors.map(author => author.id)).size !== value.authors.length) throw new TypeError("Project author profiles must be complete, unique and bounded.");
  if (!Array.isArray(value.sourceFiles) || value.sourceFiles.length > SOURCE_PACKAGE_LIMITS.maxFiles
    || value.sourceFiles.some(file => !plain(file) || Object.keys(file).sort().join() !== "fileName,id,mediaType,rawBytes,rawSha256"
      || !text(file.fileName, 240) || !text(file.mediaType, 160) || !/^[a-f0-9]{64}$/.test(String(file.id)) || !/^[a-f0-9]{64}$/.test(String(file.rawSha256))
      || !Number.isSafeInteger(file.rawBytes) || Number(file.rawBytes) < 1 || Number(file.rawBytes) > SOURCE_PACKAGE_LIMITS.maxFileBytes)
    || new Set(value.sourceFiles.map(file => file.id)).size !== value.sourceFiles.length
    || new Set(value.sourceFiles.map(file => file.fileName)).size !== value.sourceFiles.length
    || value.sourceInput === null && value.sourceFiles.length) throw new TypeError("Project source catalogue is invalid or exceeds its fixed envelope.");
  if (!Array.isArray(value.messages) || value.messages.length > 1000 || value.messages.some(item => !plain(item)
    || Object.keys(item).sort().join() !== "content,createdAt,id" || !text(item.id, 160) || !text(item.content, 64 * 1024, false)
    || Buffer.byteLength(item.content) > 64 * 1024 || !Number.isSafeInteger(item.createdAt) || Number(item.createdAt) < 0)
    || new Set(value.messages.map(item => item.id)).size !== value.messages.length) throw new TypeError("Project messages must be complete, bounded and uniquely identified.");
  if (value.retrievalClaims !== undefined && (!Array.isArray(value.retrievalClaims) || value.retrievalClaims.length > 4 + MAXIMUM_RETRIEVAL_GRANTS * MAXIMUM_RETRIEVAL_OPERATIONS_PER_GRANT
    || value.retrievalClaims.some(item => !plain(item) || Object.keys(item).some(key => !["id", "state", "receipt", "workspaceTool", "sourceScopeSha256", "checkpointFingerprint", "grantId"].includes(key))
      || !text(item.id, 160) || !["claimed", "recorded"].includes(String(item.state))
      || item.grantId !== undefined && (typeof item.grantId !== "string" || !/^grant:[a-f0-9]{64}$/.test(item.grantId))
      || item.receipt !== undefined && !validateV4BlobRef(item.receipt) || item.state === "recorded" && !validateV4BlobRef(item.receipt)
      || item.state === "claimed" && item.receipt !== undefined
      || item.sourceScopeSha256 !== undefined && !/^[a-f0-9]{64}$/.test(String(item.sourceScopeSha256))
      || item.checkpointFingerprint !== undefined && !/^[a-f0-9]{64}$/.test(String(item.checkpointFingerprint))
      || item.workspaceTool !== undefined && !validToolClaim(item))
    || new Set(value.retrievalClaims.map(item => item.id)).size !== value.retrievalClaims.length)) throw new TypeError("Project retrieval claims must preserve their bounded immutable identities.");
  validateRetrievalLedger(value as unknown as V4WorkspaceProject);
  if (value.executionConfig !== undefined) {
    const config = value.executionConfig;
    if (!plain(config) || Object.keys(config).sort().join() !== "boundSessionRevision,configuredAt,interpreterSha256,pythonExecutable,revision,rootPath,schemaVersion,workspacePath"
      || config.schemaVersion !== "v4-project-execution-config-v1" || !Number.isSafeInteger(config.revision) || Number(config.revision) < 1
      || !Number.isSafeInteger(config.configuredAt) || Number(config.configuredAt) < 0
      || config.boundSessionRevision !== null && (!Number.isSafeInteger(config.boundSessionRevision) || Number(config.boundSessionRevision) < 0)
      || !text(config.pythonExecutable, 4096) || !path.isAbsolute(config.pythonExecutable) || !/^[a-f0-9]{64}$/.test(String(config.interpreterSha256))
      || !text(config.workspacePath, 4096) || !path.isAbsolute(config.workspacePath) || !text(config.rootPath, 4096)
      || config.rootPath !== path.join(config.workspacePath, "autophysicist-output", "v4-executions")) throw new TypeError("Invalid explicitly selected project execution configuration.");
  }
  if (value.executionFence !== undefined) {
    const fence = value.executionFence;
    if (!plain(fence) || Object.keys(fence).sort().join() !== "pinnedAt,pythonExecutable,rootPath"
      || !text(fence.rootPath, 4096) || !path.isAbsolute(fence.rootPath)
      || !text(fence.pythonExecutable, 4096) || !path.isAbsolute(fence.pythonExecutable)
      || !Number.isSafeInteger(fence.pinnedAt) || Number(fence.pinnedAt) < 0) throw new TypeError("Invalid project execution path fence.");
  }
}
function validToolClaim(claim: Record<string, unknown>): boolean {
  const tool = claim.workspaceTool;
  if (!plain(tool) || !["attemptId,inputFingerprint,policyArtifactId,policySha256,queries,responseSha256,schemaVersion,stageId,tool",
    "attemptId,dataDiscovery,inputFingerprint,policyArtifactId,policySha256,queries,responseSha256,schemaVersion,stageId,tool"].includes(Object.keys(tool).sort().join())
    || tool.schemaVersion !== "v4-pending-workspace-tool-v1" || !["literature_search", "arxiv_full_text"].includes(String(tool.tool))
    || Object.hasOwn(tool, "dataDiscovery") && (tool.tool !== "literature_search" || tool.stageId !== "data_contract" || !validDataSourceDiscoveryBinding(tool.dataDiscovery))
    || !text(tool.attemptId, 160) || !text(tool.stageId, 160) || !text(tool.policyArtifactId, 160)
    || ![tool.responseSha256, tool.inputFingerprint, tool.policySha256, claim.sourceScopeSha256, claim.checkpointFingerprint].every(value => /^[a-f0-9]{64}$/.test(String(value)))
    || claim.id !== `tool:${createHash("sha256").update(`${tool.attemptId}\0${tool.responseSha256}`).digest("hex")}`
    || !Array.isArray(tool.queries) || !tool.queries.length || tool.queries.length > (tool.tool === "arxiv_full_text" ? 6 : 2)) return false;
  // Structural storage check only. The exact frozen request and policy separately authorize providers.
  if (tool.tool === "arxiv_full_text") { try { fullTextQueries(tool.queries, true); return FULL_TEXT_ACQUISITION_STAGES.includes(tool.stageId); } catch { return false; } }
  return new Set(tool.queries.map(query => plain(query) ? query.id : null)).size === tool.queries.length && tool.queries.every(query => plain(query)
    && Object.keys(query).every(key => ["id", "provider", "query", "maxResults"].includes(key))
    && typeof query.id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,80}$/.test(query.id)
    && ["arxiv", "inspire"].includes(String(query.provider)) && text(query.query, 4096)
    && (query.maxResults === undefined || Number.isSafeInteger(query.maxResults) && Number(query.maxResults) >= 1 && Number(query.maxResults) <= 10));
}
function preserveClaims(previous: V4WorkspaceProject | null, next: V4WorkspaceProject): void {
  preserveRetrievalLedger(previous, next);
  for (const [index, prior] of (previous?.retrievalClaims ?? []).entries()) {
    const current = next.retrievalClaims?.[index];
    if (!current || !isDeepStrictEqual({ ...prior, state: undefined, receipt: undefined }, { ...current, state: undefined, receipt: undefined })
      || prior.state === "recorded" && !isDeepStrictEqual(prior, current)) throw new Error("Retrieval claim identity, order, budget and recorded receipt are immutable.");
  }
}
async function readRevision(filename: string, remainingBytes = 64 * 1024 * 1024): Promise<Buffer> {
  await requireV4BlobDirectory(path.dirname(filename), false);
  const before = await fs.lstat(filename);
  if (!before.isFile() || before.isSymbolicLink() || before.size > 1024 * 1024 || before.size > remainingBytes) throw new Error("Unsafe or oversized project revision.");
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== before.size || opened.dev !== before.dev || opened.ino !== before.ino) throw new Error("Project revision changed while opening.");
    const bytes = Buffer.alloc(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const part = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!part.bytesRead) throw new Error("Project revision changed during read.");
      offset += part.bytesRead;
    }
    if ((await handle.stat()).size !== before.size) throw new Error("Project revision changed during read.");
    return bytes;
  } finally { await handle.close(); }
}
function sourceCopy(input: SourcePackageInput): SourcePackageInput {
  const copy = structuredClone(input);
  if (!plain(copy) || Object.keys(copy).some(key => !["files", "claimedIdentity", "mainSourcePath"].includes(key))
    || !Array.isArray(copy.files) || copy.files.length > SOURCE_PACKAGE_LIMITS.maxFiles) throw new TypeError("A bounded complete draft source input is required.");
  let total = 0;
  for (const file of copy.files) {
    if (!plain(file) || !text(file.fileName, 240) || !text(file.mediaType, 160) || typeof file.contentBase64 !== "string"
      || file.contentBase64.length > Math.ceil(SOURCE_PACKAGE_LIMITS.maxFileBytes / 3) * 4) throw new TypeError("Invalid bounded draft source file.");
    const bytes = Buffer.from(file.contentBase64, "base64"); total += bytes.length;
    if (!bytes.length || bytes.toString("base64") !== file.contentBase64 || bytes.length > SOURCE_PACKAGE_LIMITS.maxFileBytes || total > SOURCE_PACKAGE_LIMITS.maxRawBytes)
      throw new TypeError("Draft source must retain complete canonical file bytes inside the fixed source envelope.");
  }
  if (new Set(copy.files.map(file => file.fileName)).size !== copy.files.length) throw new TypeError("Draft source names must be unique.");
  return copy;
}
export function requireV4ProjectId(id: string): string {
  if (!/^v4-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new TypeError("Invalid v4 project identity.");
  return id;
}
export function publicDraft(project: V4WorkspaceProject): V4WorkspaceDraft {
  const { id, revision, createdAt, updatedAt, title, authors, archived, sourceFiles, messages } = project;
  return structuredClone({ id, revision, createdAt, updatedAt, title, authors, archived, sourceFiles, messages });
}
/** Workspace drafts are not scientific sessions. Every edit is a recoverable immutable revision.
 * Removing a pre-intake source only unlinks its draft reference, never deletes stored bytes.
 */
export class V4WorkspaceProjects {
  readonly blobs: V4BlobStore;
  constructor(readonly rootPath: string) {
    if (typeof rootPath !== "string" || !rootPath.trim()) throw new TypeError("An explicit project metadata root is required.");
    this.rootPath = path.resolve(rootPath);
    this.blobs = new V4BlobStore({ rootPath: path.join(this.rootPath, "blobs") });
  }
  private directory(id: string) { return path.join(this.rootPath, "records", requireV4ProjectId(id)); }
  async read(id: string): Promise<V4WorkspaceProject | null> {
    const directory = this.directory(id);
    if (!await requireV4BlobDirectory(directory, false)) return null;
    const files = (await fs.readdir(directory)).filter(name => !name.startsWith(".pending-"));
    if (!files.length) return null;
    if (files.length > 1000 || files.some(name => !/^revision-(0|[1-9]\d*)\.json$/.test(name))) throw new Error("Invalid project revision journal.");
    files.sort((a, b) => Number(a.slice(9, -5)) - Number(b.slice(9, -5)));
    let previous: string | null = null, project: V4WorkspaceProject | null = null;
    let total = 0;
    for (const [index, name] of files.entries()) {
      if (name !== `revision-${index}.json`) throw new Error("Project revision journal has a gap.");
      const bytes = await readRevision(path.join(directory, name), 64 * 1024 * 1024 - total); total += bytes.length;
      const record = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as { project: V4WorkspaceProject; previous: string | null; sha256: string };
      if (!plain(record) || Object.keys(record).sort().join() !== "previous,project,sha256") throw new Error("Invalid project revision journal record.");
      if (record.previous !== previous || record.sha256 !== hash({ project: record.project, previous })
        || record.project?.schemaVersion !== "v4-workspace-project-v1" || record.project.id !== id || record.project.revision !== index)
        throw new Error("Project revision integrity check failed.");
      validateProject(record.project);
      preserveClaims(project, record.project);
      previous = record.sha256; project = record.project;
    }
    return project;
  }
  async list(): Promise<V4WorkspaceProject[]> {
    const directory = path.join(this.rootPath, "records");
    if (!await requireV4BlobDirectory(directory, false)) return [];
    const names = await fs.readdir(directory);
    if (names.length > 1000) throw new Error("Project count exceeds the bounded workspace allowance.");
    const records: V4WorkspaceProject[] = [];
    for (const name of names) { const record = await this.read(name); if (record) records.push(record); }
    return records.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async create(workspacePath: string, existingId?: string, authors: AuthorProfile[] = []): Promise<V4WorkspaceProject> {
    const initialAuthors = structuredClone(authors);
    if (!text(workspacePath, 4096) || !path.isAbsolute(workspacePath)) throw new TypeError("An explicit absolute project workspace path is required.");
    if ((await this.list()).length >= 1000) throw new Error("Workspace project allowance exhausted.");
    const now = Date.now();
    const project: V4WorkspaceProject = { schemaVersion: "v4-workspace-project-v1", id: existingId ? requireV4ProjectId(existingId) : `v4-${randomUUID()}`, revision: 0,
      createdAt: now, updatedAt: now, title: "New research project", authors: initialAuthors, archived: false, sourceFiles: [], messages: [],
      sourceInput: null, acquisitionReceipt: null, selectedModelId: null, externalDataAcquisitionEnabled: WORKSPACE_ACQUISITION_ENABLED, workspacePath, error: null };
    await this.publish(project, null); return project;
  }
  async update(id: string, expectedRevision: number, edit: (project: V4WorkspaceProject) => void): Promise<V4WorkspaceProject> {
    const current = await this.read(id);
    if (!current || current.revision !== expectedRevision) throw new V4StoreConflictError("Project changed; refresh before retrying this explicit action.");
    const next = structuredClone(current); edit(next);
    validateProject(next); preserveClaims(current, next);
    next.id = current.id; next.createdAt = current.createdAt; next.revision = current.revision + 1; next.updatedAt = Date.now();
    if (next.revision >= 1000) throw new Error("Project edit allowance exhausted; saved evidence remains intact.");
    // Derive previous hash from the exact immutable record, not a mutable head pointer.
    const previousFile = path.join(this.directory(id), `revision-${current.revision}.json`);
    const previous = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readRevision(previousFile))) as { sha256: string };
    await this.publish(next, previous.sha256); return next;
  }
  /** Atomically publish copied metadata WITH charged retrieval claims. No empty
   * intermediate draft may accidentally regain the source's retrieval quota. */
  async createLinked(source: V4WorkspaceProject, id: string, titleSuffix = " / linked continuation"): Promise<V4WorkspaceProject> {
    requireV4ProjectId(id);
    if (id === source.id) throw new TypeError("Continuation must use a new project identity.");
    const existing = await this.read(id); if (existing) return existing;
    const next = structuredClone(source), now = Date.now();
    next.id = id; next.revision = 0; next.createdAt = now; next.updatedAt = now;
    next.title = `${source.title.slice(0, 470)}${titleSuffix}`; next.archived = false; next.error = null;
    delete next.executionConfig; delete next.executionFence; delete next.stopAfterStageId;
    const copy = async (ref: V4BlobRef) => this.blobs.put(id, await this.blobs.read(source.id, ref));
    if (source.sourceInput) next.sourceInput = await copy(source.sourceInput);
    if (source.acquisitionReceipt) next.acquisitionReceipt = await copy(source.acquisitionReceipt);
    if (source.preparedSeed) next.preparedSeed = await copy(source.preparedSeed);
    for (const claim of next.retrievalClaims ?? []) if (claim.receipt) claim.receipt = await copy(claim.receipt);
    try { await this.publish(next, null); }
    catch (error) { const raced = await this.read(id); if (!raced || !isDeepStrictEqual(raced.retrievalClaims, next.retrievalClaims)
      || !isDeepStrictEqual(raced.retrievalGrants, next.retrievalGrants)) throw error; return raced; }
    return next;
  }
  private async publish(project: V4WorkspaceProject, previous: string | null): Promise<void> {
    validateProject(project);
    const directory = this.directory(project.id); await requireV4BlobDirectory(directory, true);
    const value = { project, previous }, bytes = Buffer.from(JSON.stringify({ ...value, sha256: hash(value) }));
    if (bytes.length > 1024 * 1024) throw new TypeError("Draft metadata exceeds 1 MiB; original source bytes remain separately stored.");
    const temporary = path.join(directory, `.pending-${randomUUID()}`);
    const handle = await fs.open(temporary, "wx", 0o600);
    try {
      try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
      await requireV4BlobDirectory(directory, false);
      try { await fs.link(temporary, path.join(directory, `revision-${project.revision}.json`)); }
      catch (error) { if ((error as NodeJS.ErrnoException)?.code === "EEXIST") throw new V4StoreConflictError("Concurrent project edit; refresh before retrying."); throw error; }
    } finally { await fs.unlink(temporary).catch(error => { if (!missing(error)) throw error; }); }
  }
  async source(project: V4WorkspaceProject): Promise<SourcePackageInput> {
    return project.sourceInput ? sourceCopy(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await this.blobs.read(project.id, project.sourceInput))) as SourcePackageInput) : { files: [] };
  }
  async saveSource(project: V4WorkspaceProject, input: SourcePackageInput, acquisitionReceipt?: unknown): Promise<V4WorkspaceProject> {
    // Pin both identity and content before the first await; metadata must describe the exact stored blob.
    const frozenProject = structuredClone(project), frozenInput = sourceCopy(input);
    const receiptBytes = acquisitionReceipt === undefined ? null : Buffer.from(JSON.stringify(acquisitionReceipt));
    const sourceInput = await this.blobs.put(frozenProject.id, Buffer.from(JSON.stringify(frozenInput)));
    const receipt = receiptBytes === null ? null : await this.blobs.put(frozenProject.id, receiptBytes);
    return this.update(frozenProject.id, frozenProject.revision, next => {
      next.sourceInput = sourceInput; next.acquisitionReceipt = receipt;
      // If preparation crashes, the next start must rebuild this new source, never reuse an older seed.
      delete next.preparedSeed;
      next.sourceFiles = frozenInput.files.map(file => { const bytes = Buffer.from(file.contentBase64, "base64"); const rawSha256 = createHash("sha256").update(bytes).digest("hex");
        return { id: hash([file.fileName, rawSha256]), fileName: file.fileName, mediaType: file.mediaType, rawBytes: bytes.length, rawSha256 }; });
    });
  }
}
