import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { NormalizedModelMessage } from "../types.js";
import {
  collectWorkflowArtifactPackIds,
  estimateWorkflowTokens,
  replaceWorkflowArtifactBodiesWithReferences,
  type ParsedWorkflowArtifactMarker,
} from "./workflowPromptInput.js";
import {
  ARTIFACT_CLASSIFICATION_MANIFEST_NAME,
  inferWorkflowArtifactClassFromPath,
  type WorkflowArtifactClass,
  type WorkflowArtifactClassificationManifest,
} from "./workflowArtifactClassification.js";

export type WorkflowArtifactAccessOperation = "list" | "search" | "read";

export type WorkflowArtifactReadLocator =
  | { type: "all" }
  | { type: "line_range"; start: number; end: number }
  | { type: "char_range"; start: number; end: number }
  | { type: "latex_label"; value: string }
  | { type: "json_pointer"; value: string };

export interface StoredWorkflowArtifact {
  id: string;
  label: string;
  sessionId: string;
  stage: string;
  mediaType: string;
  sourcePath?: string;
  storedPath: string;
  sha256: string;
  byteLength: number;
  charCount: number;
  lineCount: number;
  estimatedTokens: number;
  required: boolean;
  mode: string;
  artifactClass: WorkflowArtifactClass;
  supersedes: string[];
  createdAt: string;
  contentAuthority: "upstream-artifact";
}

export interface WorkflowArtifactCatalog {
  schemaVersion: "autophysicist-artifact-catalog-v1";
  sessionId: string;
  createdAt: string;
  updatedAt: string;
  artifacts: StoredWorkflowArtifact[];
}

export interface CurrentWorkflowArtifactRevisionResolution {
  declared: StoredWorkflowArtifact;
  current: StoredWorkflowArtifact;
  superseded: boolean;
}

export interface LoadedWorkflowArtifact {
  entry: StoredWorkflowArtifact;
  content: string;
}

export interface WorkflowArtifactAccessRequest {
  requestId: string;
  operation: WorkflowArtifactAccessOperation;
  artifactId?: string;
  query?: string;
  locator?: WorkflowArtifactReadLocator;
  includeArtifactClasses?: WorkflowArtifactClass[];
  reason: string;
}

export interface WorkflowArtifactAccessResult {
  requestId: string;
  operation: WorkflowArtifactAccessOperation;
  status: "ok" | "not_found" | "invalid_request";
  artifactId?: string;
  sha256?: string;
  locator?: WorkflowArtifactReadLocator;
  content?: string;
  matches?: Array<{ line: number; charStart: number; text: string }>;
  artifacts?: StoredWorkflowArtifact[];
  error?: string;
}

export interface ApiAuthoredArtifactReadCheckpoint {
  schemaVersion: "autophysicist-artifact-read-checkpoint-v1";
  targetStage: string;
  cumulativeFindings: unknown[];
  inspectedEvidence: unknown[];
  unresolvedQuestions: unknown[];
  coverageProgress: Record<string, unknown>;
  [key: string]: unknown;
}

export interface WorkflowArtifactAccessResultManifestEntry {
  requestId: string;
  operation: WorkflowArtifactAccessOperation;
  status: WorkflowArtifactAccessResult["status"];
  artifactId?: string;
  sha256?: string;
  locator?: WorkflowArtifactReadLocator;
  contentSha256?: string;
  contentCharCount?: number;
  matchCount?: number;
  listedArtifactCount?: number;
  error?: string;
}

export function parseApiAuthoredArtifactReadCheckpoint(
  value: unknown,
): ApiAuthoredArtifactReadCheckpoint | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== "autophysicist-artifact-read-checkpoint-v1") return undefined;
  if (typeof record.targetStage !== "string" || !record.targetStage.trim()) return undefined;
  if (!Array.isArray(record.cumulativeFindings)) return undefined;
  if (!Array.isArray(record.inspectedEvidence)) return undefined;
  if (!Array.isArray(record.unresolvedQuestions)) return undefined;
  if (!record.coverageProgress || typeof record.coverageProgress !== "object" || Array.isArray(record.coverageProgress)) {
    return undefined;
  }
  return record as ApiAuthoredArtifactReadCheckpoint;
}

export function buildWorkflowArtifactAccessResultManifest(
  results: WorkflowArtifactAccessResult[],
): WorkflowArtifactAccessResultManifestEntry[] {
  return results.map((result) => ({
    requestId: result.requestId,
    operation: result.operation,
    status: result.status,
    artifactId: result.artifactId,
    sha256: result.sha256,
    locator: result.locator,
    contentSha256:
      typeof result.content === "string" ? createHash("sha256").update(result.content, "utf8").digest("hex") : undefined,
    contentCharCount: typeof result.content === "string" ? result.content.length : undefined,
    matchCount: result.matches?.length,
    listedArtifactCount: result.artifacts?.length,
    error: result.error,
  }));
}

export function deduplicateWorkflowArtifactAccessResults(
  results: WorkflowArtifactAccessResult[],
): WorkflowArtifactAccessResult[] {
  const seen = new Set<string>();
  const unique: WorkflowArtifactAccessResult[] = [];
  for (const result of results) {
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          operation: result.operation,
          status: result.status,
          artifactId: result.artifactId,
          sha256: result.sha256,
          locator: result.locator,
          content: result.content,
          matches: result.matches,
          artifacts: result.artifacts,
          error: result.error,
        }),
        "utf8",
      )
      .digest("hex");
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    unique.push(result);
  }
  return unique;
}

export function buildRollingWorkflowArtifactAccessMessages(options: {
  baseMessages: NormalizedModelMessage[];
  checkpoint?: ApiAuthoredArtifactReadCheckpoint;
  priorResultManifest?: WorkflowArtifactAccessResultManifestEntry[];
  latestResults?: WorkflowArtifactAccessResult[];
  notice?: Record<string, unknown>;
}): NormalizedModelMessage[] {
  const hasUpdate =
    options.checkpoint ||
    options.priorResultManifest?.length ||
    options.latestResults?.length ||
    options.notice;
  if (!hasUpdate) return options.baseMessages.map((message) => ({ ...message }));
  return [
    ...options.baseMessages.map((message) => ({ ...message })),
    {
      role: "user",
      content: JSON.stringify({
        schemaVersion: "autophysicist-artifact-access-round-v2",
        instruction:
          "Continue from the API-authored rolling checkpoint. Earlier exact reads remain immutable in the Artifact Store and are represented by the mechanical manifest; only the newest exact result batch is repeated here. Preserve every cumulative scientific finding in the next checkpoint or finish with a complete Scientific State Pack.",
        apiAuthoredCheckpoint: options.checkpoint ?? null,
        priorResultManifest: options.priorResultManifest ?? [],
        latestResults: options.latestResults ?? [],
        notice: options.notice ?? null,
      }),
    },
  ];
}

export interface RegisteredWorkflowPromptArtifacts {
  messages: NormalizedModelMessage[];
  stageContractSha256: string;
  catalog: WorkflowArtifactCatalog;
  catalogPath: string;
  storeRoot: string;
  currentArtifactIds: string[];
}

const catalogLocks = new Map<string, Promise<void>>();
const currentSourceHashCache = new Map<string, {
  byteLength: number;
  modifiedAtMs: number;
  sha256: string;
}>();
const CURRENT_TEXT_AUTHORITY_EXTENSIONS = new Set([
  ".bib",
  ".csv",
  ".json",
  ".log",
  ".md",
  ".py",
  ".tex",
  ".tsv",
  ".txt",
]);

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const ARTIFACT_REGISTRATION_PATTERN =
  /\[\[AP_ARTIFACT_(?:STORED|EXCLUDED|MISSING|REFERENCE)\b[\s\S]*?\]\]/g;
const TRANSIENT_TRANSPORT_METADATA_PATTERN =
  /("(?:createdAt|updatedAt|generatedAt|receivedAt|requestedAt|startedAt|completedAt|persistedAt|savedAt|exportedAt|indexedAt|lastModifiedAt|created_at|updated_at|generated_at|received_at|requested_at|started_at|completed_at|persisted_at|saved_at|exported_at|indexed_at|last_modified_at)"\s*:\s*)(?:"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/g;

function compareArtifactRegistrations(left: string, right: string): number {
  const identity = (registration: string): [string, string] => [
    /\bid=([^\s\]]+)/.exec(registration)?.[1] ?? "",
    /\bsha256=([^\s\]]+)/.exec(registration)?.[1] ?? "",
  ];
  const [leftId, leftSha256] = identity(left);
  const [rightId, rightSha256] = identity(right);
  if (leftId < rightId) return -1;
  if (leftId > rightId) return 1;
  if (leftSha256 < rightSha256) return -1;
  if (leftSha256 > rightSha256) return 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Hash the durable scientific/stage contract while excluding transport-only
 * timestamps and artifact registration order. Artifact identities remain in
 * the hash as a sorted registration manifest, so a changed ID, SHA-256, or
 * registration property still invalidates the checkpoint.
 */
export function buildWorkflowArtifactAccessStageContractSha256(
  messages: NormalizedModelMessage[],
  artifactMetadata: ReadonlyArray<Pick<
    ParsedWorkflowArtifactMarker,
    | "id"
    | "label"
    | "sha256"
    | "sourcePath"
    | "stage"
    | "mode"
    | "artifactClass"
    | "required"
    | "supersedes"
  >> = [],
): string {
  const registrations: string[] = [];
  const normalizedMessages = messages.map((message) => ({
    ...message,
    content: message.content
      .replace(ARTIFACT_REGISTRATION_PATTERN, (registration) => {
        registrations.push(registration.replace(/\s+/g, " ").trim());
        return "[[AP_ARTIFACT_REGISTRATION]]";
      })
      .replace(TRANSIENT_TRANSPORT_METADATA_PATTERN, '$1"<transient-transport-metadata>"'),
  }));
  registrations.sort(compareArtifactRegistrations);
  const stableArtifactMetadata = [...new Map(
    artifactMetadata.map((artifact) => {
      const normalized = {
        id: artifact.id,
        label: artifact.label,
        sha256: artifact.sha256,
        sourcePath: artifact.sourcePath ? normalizePathForArtifact(artifact.sourcePath) : null,
        stage: artifact.stage ?? null,
        mode: artifact.mode ?? "full",
        artifactClass: artifact.artifactClass,
        required: artifact.required,
        supersedes: [...new Set(artifact.supersedes)].sort(),
      };
      return [`${normalized.id}\u0000${normalized.sha256}\u0000${JSON.stringify(normalized)}`, normalized];
    }),
  ).values()].sort((left, right) => {
    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    if (left.sha256 < right.sha256) return -1;
    if (left.sha256 > right.sha256) return 1;
    return JSON.stringify(left).localeCompare(JSON.stringify(right));
  });
  return sha256Text(JSON.stringify({
    messages: normalizedMessages,
    registrations,
    artifactMetadata: stableArtifactMetadata,
  }));
}

function normalizePathForArtifact(value: string): string {
  return value.replace(/\\/g, "/");
}

function inferMediaType(marker: Pick<ParsedWorkflowArtifactMarker, "sourcePath">): string {
  const extension = path.extname(marker.sourcePath ?? "").toLowerCase();
  if (extension === ".json") return "application/json";
  if (extension === ".tex" || extension === ".latex") return "application/x-tex";
  if (extension === ".csv") return "text/csv";
  if (extension === ".tsv") return "text/tab-separated-values";
  if (extension === ".log") return "text/plain";
  return "text/plain";
}

function resolveStoreRoot(workspacePath: string, sessionId: string): string {
  return path.join(path.resolve(workspacePath), "autophysicist-output", sessionId, "artifact-store");
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function sourcePathTailForSession(sourcePath: string | undefined, sessionId: string): string | undefined {
  if (!sourcePath) return undefined;
  const normalized = normalizePathForArtifact(sourcePath);
  const marker = `/autophysicist-output/${sessionId}/`;
  const markerIndex = normalized.toLowerCase().indexOf(marker.toLowerCase());
  if (markerIndex >= 0) return normalized.slice(markerIndex + marker.length);
  const relativeMarker = `autophysicist-output/${sessionId}/`;
  const relativeIndex = normalized.toLowerCase().indexOf(relativeMarker.toLowerCase());
  if (relativeIndex >= 0) return normalized.slice(relativeIndex + relativeMarker.length);
  return normalized.replace(/^\.\//, "");
}

async function loadArtifactClassifications(
  catalogPath: string,
  sessionId: string,
): Promise<{ available: boolean; classes: Map<string, WorkflowArtifactClass> }> {
  const manifestPath = path.join(path.dirname(path.dirname(catalogPath)), ARTIFACT_CLASSIFICATION_MANIFEST_NAME);
  try {
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8")) as WorkflowArtifactClassificationManifest;
    if (
      manifest.schemaVersion !== "autophysicist-artifact-classification-v1" ||
      manifest.sessionId !== sessionId ||
      !Array.isArray(manifest.entries)
    ) {
      return { available: false, classes: new Map() };
    }
    return {
      available: true,
      classes: new Map(
        manifest.entries.map((entry) => [normalizePathForArtifact(entry.relativePath), entry.artifactClass]),
      ),
    };
  } catch {
    return { available: false, classes: new Map() };
  }
}

async function currentSessionOutputTextHash(
  catalogPath: string,
  sessionId: string,
  sourcePath: string | undefined,
): Promise<string | undefined> {
  if (!sourcePath || sourcePath.includes("://")) return undefined;
  const normalizedSourcePath = normalizePathForArtifact(sourcePath);
  const sessionMarker = `autophysicist-output/${sessionId}/`;
  if (!normalizedSourcePath.toLowerCase().includes(sessionMarker.toLowerCase())) return undefined;
  const sourceTail = sourcePathTailForSession(sourcePath, sessionId);
  if (!sourceTail || !CURRENT_TEXT_AUTHORITY_EXTENSIONS.has(path.extname(sourceTail).toLowerCase())) {
    return undefined;
  }
  const outputRoot = path.dirname(path.dirname(catalogPath));
  const absolutePath = path.resolve(outputRoot, sourceTail);
  const relative = path.relative(outputRoot, absolutePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
  try {
    const metadata = await fs.stat(absolutePath);
    if (!metadata.isFile()) return undefined;
    const cached = currentSourceHashCache.get(absolutePath);
    if (
      cached &&
      cached.byteLength === metadata.size &&
      cached.modifiedAtMs === metadata.mtimeMs
    ) {
      return cached.sha256;
    }
    const sha256 = createHash("sha256").update(await fs.readFile(absolutePath)).digest("hex");
    currentSourceHashCache.set(absolutePath, {
      byteLength: metadata.size,
      modifiedAtMs: metadata.mtimeMs,
      sha256,
    });
    return sha256;
  } catch {
    return undefined;
  }
}

async function loadCatalog(catalogPath: string, sessionId: string): Promise<WorkflowArtifactCatalog> {
  try {
    const parsed = JSON.parse(await fs.readFile(catalogPath, "utf8")) as WorkflowArtifactCatalog;
    if (parsed.schemaVersion !== "autophysicist-artifact-catalog-v1" || !Array.isArray(parsed.artifacts)) {
      throw new Error(`Unsupported workflow artifact catalog at ${catalogPath}.`);
    }
    const classifications = await loadArtifactClassifications(catalogPath, sessionId);
    const artifacts = await Promise.all(parsed.artifacts.map(async (artifact) => {
      const sourceTail = sourcePathTailForSession(artifact.sourcePath, sessionId);
      const classified = classifications.classes.get(sourceTail ?? "");
      const sourceIsSessionOutput = Boolean(
        artifact.sourcePath &&
        normalizePathForArtifact(artifact.sourcePath)
          .toLowerCase()
          .includes(`autophysicist-output/${sessionId}/`.toLowerCase()),
      );
      const inferredClass = classified ??
        (classifications.available && sourceIsSessionOutput
          ? "history_debug"
          : artifact.artifactClass === "presentation" || artifact.artifactClass === "history_debug"
            ? artifact.artifactClass
            : inferWorkflowArtifactClassFromPath(artifact.sourcePath));
      const currentSourceSha256 =
        sourceIsSessionOutput && inferredClass !== "history_debug"
          ? await currentSessionOutputTextHash(catalogPath, sessionId, artifact.sourcePath)
          : undefined;
      return {
        ...artifact,
        artifactClass:
          currentSourceSha256 && currentSourceSha256 !== artifact.sha256
            ? "history_debug"
            : inferredClass,
      };
    }));
    return {
      ...parsed,
      artifacts,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    const now = new Date().toISOString();
    return {
      schemaVersion: "autophysicist-artifact-catalog-v1",
      sessionId,
      createdAt: now,
      updatedAt: now,
      artifacts: [],
    };
  }
}

async function withCatalogLock<T>(catalogPath: string, task: () => Promise<T>): Promise<T> {
  const previous = catalogLocks.get(catalogPath) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => gate);
  catalogLocks.set(catalogPath, queued);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (catalogLocks.get(catalogPath) === queued) {
      catalogLocks.delete(catalogPath);
    }
  }
}

async function writeCatalog(catalogPath: string, catalog: WorkflowArtifactCatalog): Promise<void> {
  const temporaryPath = `${catalogPath}.${randomUUID()}.tmp`;
  await fs.writeFile(temporaryPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  await fs.rename(temporaryPath, catalogPath);
}

function uniqueArtifactsById(artifacts: StoredWorkflowArtifact[]): StoredWorkflowArtifact[] {
  const entries = new Map<string, StoredWorkflowArtifact>();
  for (const artifact of artifacts) {
    const previous = entries.get(artifact.id);
    const previousSourcePath = previous?.sourcePath?.trim();
    const nextSourcePath = artifact.sourcePath?.trim();
    const preservePreviousSource =
      artifact.artifactClass !== "canonical" &&
      previousSourcePath &&
      !previousSourcePath.includes("://") &&
      (!nextSourcePath || nextSourcePath.includes("://"));
    entries.set(
      artifact.id,
      preservePreviousSource
        ? { ...artifact, sourcePath: previousSourcePath }
        : artifact,
    );
  }
  return [...entries.values()].sort((left, right) => {
    if (left.id < right.id) return -1;
    if (left.id > right.id) return 1;
    if (left.sha256 < right.sha256) return -1;
    if (left.sha256 > right.sha256) return 1;
    return 0;
  });
}

export async function registerWorkflowPromptArtifacts(options: {
  workspacePath: string;
  sessionId: string;
  stageLabel: string;
  messages: NormalizedModelMessage[];
}): Promise<RegisteredWorkflowPromptArtifacts | undefined> {
  const currentArtifactIds = [
    ...new Set(
      options.messages.flatMap((message) => collectWorkflowArtifactPackIds(message.content)),
    ),
  ].sort();
  const externalized = replaceWorkflowArtifactBodiesWithReferences(options.messages);
  if (!externalized.artifacts.length) {
    return undefined;
  }

  const storeRoot = resolveStoreRoot(options.workspacePath, options.sessionId);
  const objectDirectory = path.join(storeRoot, "objects");
  const catalogPath = path.join(storeRoot, "catalog.json");
  await fs.mkdir(objectDirectory, { recursive: true });

  const entries: StoredWorkflowArtifact[] = [];
  for (const marker of externalized.artifacts) {
    const actualSha256 = sha256Text(marker.content);
    if (actualSha256 !== marker.sha256) {
      throw new Error(
        `Artifact ${marker.id} failed its mechanical SHA-256 integrity check; scientific content was not rewritten.`,
      );
    }
    const storedPath = path.join("objects", `${actualSha256}.txt`);
    const absoluteStoredPath = path.join(storeRoot, storedPath);
    if (!(await pathExists(absoluteStoredPath))) {
      await fs.writeFile(absoluteStoredPath, marker.content, "utf8");
    }
    entries.push({
      id: marker.id,
      label: marker.label,
      sessionId: options.sessionId,
      stage: marker.stage || options.stageLabel,
      mediaType: inferMediaType(marker),
      sourcePath: marker.sourcePath,
      storedPath: normalizePathForArtifact(storedPath),
      sha256: actualSha256,
      byteLength: Buffer.byteLength(marker.content, "utf8"),
      charCount: marker.content.length,
      lineCount: marker.content ? marker.content.split(/\r?\n/g).length : 0,
      estimatedTokens: estimateWorkflowTokens(marker.content),
      required: marker.required,
      mode: marker.mode ?? "full",
      artifactClass: marker.artifactClass,
      supersedes: marker.supersedes,
      createdAt: new Date().toISOString(),
      contentAuthority: "upstream-artifact",
    });
  }

  const catalog = await withCatalogLock(catalogPath, async () => {
    const current = await loadCatalog(catalogPath, options.sessionId);
    const next: WorkflowArtifactCatalog = {
      ...current,
      updatedAt: new Date().toISOString(),
      artifacts: uniqueArtifactsById([...current.artifacts, ...entries]),
    };
    await writeCatalog(catalogPath, next);
    return next;
  });

  return {
    messages: externalized.messages,
    stageContractSha256: buildWorkflowArtifactAccessStageContractSha256(
      externalized.messages,
      externalized.artifacts,
    ),
    catalog,
    catalogPath,
    storeRoot,
    // Keep the Artifact Store planner and the downstream stage validator on
    // the same exact coverage universe. Explicit AP_ARTIFACT_MISSING markers
    // are scientific obligations even though they have no bytes to register.
    currentArtifactIds,
  };
}

export interface WorkflowArtifactObjectRegistration {
  id: string;
  label: string;
  content: string;
  sourcePath?: string;
  stage?: string;
  required?: boolean;
  mode?: string;
  artifactClass?: WorkflowArtifactClass;
  supersedes?: string[];
}

/**
 * Register complete artifact bodies directly, without a prompt marker: each object is
 * stored by SHA-256 and its catalog entry merged exactly as registerWorkflowPromptArtifacts
 * records an inlined marker. Used when a call inlines a bounded head window or a locator
 * instead of the body, so the complete bytes stay addressable through artifact access.
 * Content is never rewritten; an existing object with the same hash is reused.
 */
export async function registerWorkflowArtifactObjects(options: {
  workspacePath: string;
  sessionId: string;
  stageLabel: string;
  artifacts: WorkflowArtifactObjectRegistration[];
}): Promise<{ catalog: WorkflowArtifactCatalog; catalogPath: string; entries: StoredWorkflowArtifact[] } | undefined> {
  const artifacts = options.artifacts.filter((artifact) => artifact.id.trim() && artifact.content.length > 0);
  if (!artifacts.length) {
    return undefined;
  }
  const storeRoot = resolveStoreRoot(options.workspacePath, options.sessionId);
  const objectDirectory = path.join(storeRoot, "objects");
  const catalogPath = path.join(storeRoot, "catalog.json");
  await fs.mkdir(objectDirectory, { recursive: true });

  const entries: StoredWorkflowArtifact[] = [];
  for (const artifact of artifacts) {
    const sha256 = sha256Text(artifact.content);
    const storedPath = path.join("objects", `${sha256}.txt`);
    const absoluteStoredPath = path.join(storeRoot, storedPath);
    if (!(await pathExists(absoluteStoredPath))) {
      await fs.writeFile(absoluteStoredPath, artifact.content, "utf8");
    }
    entries.push({
      id: artifact.id.trim(),
      label: artifact.label,
      sessionId: options.sessionId,
      stage: artifact.stage || options.stageLabel,
      mediaType: inferMediaType({ sourcePath: artifact.sourcePath }),
      sourcePath: artifact.sourcePath,
      storedPath: normalizePathForArtifact(storedPath),
      sha256,
      byteLength: Buffer.byteLength(artifact.content, "utf8"),
      charCount: artifact.content.length,
      lineCount: artifact.content.split(/\r?\n/g).length,
      estimatedTokens: estimateWorkflowTokens(artifact.content),
      required: artifact.required ?? false,
      mode: artifact.mode ?? "full",
      artifactClass: artifact.artifactClass ?? inferWorkflowArtifactClassFromPath(artifact.sourcePath),
      supersedes: artifact.supersedes ?? [],
      createdAt: new Date().toISOString(),
      contentAuthority: "upstream-artifact",
    });
  }

  const catalog = await withCatalogLock(catalogPath, async () => {
    const current = await loadCatalog(catalogPath, options.sessionId);
    const next: WorkflowArtifactCatalog = {
      ...current,
      updatedAt: new Date().toISOString(),
      artifacts: uniqueArtifactsById([...current.artifacts, ...entries]),
    };
    await writeCatalog(catalogPath, next);
    return next;
  });
  return { catalog, catalogPath, entries };
}

export async function readWorkflowArtifactCatalog(
  workspacePath: string,
  sessionId: string,
): Promise<WorkflowArtifactCatalog | undefined> {
  const catalogPath = path.join(resolveStoreRoot(workspacePath, sessionId), "catalog.json");
  try {
    return await loadCatalog(catalogPath, sessionId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function syncWorkflowArtifactCatalogClassifications(
  workspacePath: string,
  sessionId: string,
): Promise<WorkflowArtifactCatalog | undefined> {
  const catalogPath = path.join(resolveStoreRoot(workspacePath, sessionId), "catalog.json");
  try {
    return await withCatalogLock(catalogPath, async () => {
      const catalog = await loadCatalog(catalogPath, sessionId);
      await writeCatalog(catalogPath, catalog);
      return catalog;
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Resolve an immutable catalog entry to the byte-current canonical revision of
 * the exact same source path. This is transport lineage only: it never matches
 * by label, stage, scientific content, or semantic similarity.
 */
export function resolveCurrentWorkflowArtifactRevision(
  catalog: WorkflowArtifactCatalog,
  declared: StoredWorkflowArtifact,
): CurrentWorkflowArtifactRevisionResolution {
  if (declared.artifactClass === "canonical" || !declared.sourcePath) {
    return { declared, current: declared, superseded: false };
  }
  const normalizedSourcePath = normalizePathForArtifact(declared.sourcePath).toLowerCase();
  const currentCandidates = catalog.artifacts
    .filter(
      (entry) =>
        entry.artifactClass === "canonical" &&
        Boolean(entry.sourcePath) &&
        normalizePathForArtifact(entry.sourcePath ?? "").toLowerCase() === normalizedSourcePath,
    )
    .sort((left, right) => {
      const createdOrder = right.createdAt.localeCompare(left.createdAt);
      return createdOrder || right.id.localeCompare(left.id);
    });
  const current = currentCandidates[0] ?? declared;
  return {
    declared,
    current,
    superseded: current.id !== declared.id,
  };
}

export async function readWorkflowArtifactsByIds(options: {
  workspacePath: string;
  sessionId: string;
  artifactIds: string[];
  allowedArtifactClasses?: WorkflowArtifactClass[];
}): Promise<LoadedWorkflowArtifact[]> {
  const storeRoot = resolveStoreRoot(options.workspacePath, options.sessionId);
  const catalog = await loadCatalog(path.join(storeRoot, "catalog.json"), options.sessionId);
  const loaded: LoadedWorkflowArtifact[] = [];
  const seen = new Set<string>();
  const allowedArtifactClasses = new Set(options.allowedArtifactClasses ?? ["canonical"]);

  for (const artifactId of options.artifactIds) {
    const normalizedId = artifactId.trim();
    if (!normalizedId || seen.has(normalizedId)) continue;
    seen.add(normalizedId);
    const artifact = await loadStoredArtifact(storeRoot, catalog, normalizedId);
    if (!artifact) {
      throw new Error(`Required stored artifact ${normalizedId} was not found.`);
    }
    if (!allowedArtifactClasses.has(artifact.entry.artifactClass)) {
      throw new Error(
        `Stored artifact ${normalizedId} is classified as ${artifact.entry.artifactClass} and is not eligible for this scientific handoff.`,
      );
    }
    loaded.push(artifact);
  }

  return loaded;
}

function resolveJsonPointer(value: unknown, pointer: string): unknown {
  if (!pointer || pointer === "/") return value;
  return pointer
    .split("/")
    .slice(1)
    .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"))
    .reduce<unknown>((current, segment) => {
      const filterStart = segment.indexOf("[");
      const propertyName = filterStart > 0 ? segment.slice(0, filterStart) : "";
      const predicateText = filterStart > 0 && segment.endsWith("]")
        ? segment.slice(filterStart + 1, -1)
        : "";
      const hasStableFilter = Boolean(
        propertyName &&
        predicateText &&
        !predicateText.includes("[") &&
        !predicateText.includes("]"),
      );
      if (hasStableFilter) {
        const collection =
          current && typeof current === "object" && !Array.isArray(current)
            ? (current as Record<string, unknown>)[propertyName]
            : undefined;
        if (!Array.isArray(collection)) return undefined;
        const predicates = predicateText
          .split("|")
          .map((predicate) => {
            const separatorIndex = predicate.indexOf("=");
            if (separatorIndex <= 0) return undefined;
            return {
              key: predicate.slice(0, separatorIndex).trim(),
              value: predicate.slice(separatorIndex + 1).trim(),
            };
          })
          .filter((predicate): predicate is { key: string; value: string } =>
            Boolean(predicate?.key),
          );
        if (!predicates.length) return undefined;
        const matches = collection.filter((entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
          const record = entry as Record<string, unknown>;
          return predicates.some((predicate) => String(record[predicate.key] ?? "") === predicate.value);
        });
        if (!matches.length) return undefined;
        return matches.length === 1 ? matches[0] : matches;
      }
      if (Array.isArray(current)) {
        const index = Number(segment);
        return Number.isInteger(index) ? current[index] : undefined;
      }
      if (current && typeof current === "object") {
        return (current as Record<string, unknown>)[segment];
      }
      return undefined;
    }, value);
}

export function selectWorkflowJsonPointerContent(
  content: string,
  pointer: string,
): string | undefined {
  try {
    const value = resolveJsonPointer(JSON.parse(content) as unknown, pointer);
    return value === undefined ? undefined : JSON.stringify(value, null, 2);
  } catch {
    return undefined;
  }
}

function readLatexLabelBlock(content: string, label: string): string | undefined {
  const marker = `\\label{${label}}`;
  const markerIndex = content.indexOf(marker);
  if (markerIndex < 0) return undefined;
  const environments = ["equation", "equation*", "align", "align*", "gather", "gather*", "multline", "multline*"];
  let bestStart = -1;
  let bestEnvironment = "";
  for (const environment of environments) {
    const start = content.lastIndexOf(`\\begin{${environment}}`, markerIndex);
    if (start > bestStart) {
      bestStart = start;
      bestEnvironment = environment;
    }
  }
  if (bestStart >= 0 && bestEnvironment) {
    const endMarker = `\\end{${bestEnvironment}}`;
    const end = content.indexOf(endMarker, markerIndex);
    if (end >= 0) return content.slice(bestStart, end + endMarker.length);
  }
  const lines = content.split(/\r?\n/g);
  const labelLine = lines.findIndex((line) => line.includes(marker));
  if (labelLine < 0) return undefined;
  return lines.slice(Math.max(0, labelLine - 12), Math.min(lines.length, labelLine + 13)).join("\n");
}

async function loadStoredArtifact(
  storeRoot: string,
  catalog: WorkflowArtifactCatalog,
  artifactId: string,
): Promise<{ entry: StoredWorkflowArtifact; content: string } | undefined> {
  const entry = catalog.artifacts.find((artifact) => artifact.id === artifactId);
  if (!entry) return undefined;
  const content = await fs.readFile(path.resolve(storeRoot, entry.storedPath), "utf8");
  if (sha256Text(content) !== entry.sha256) {
    throw new Error(`Stored artifact ${artifactId} failed its SHA-256 integrity check.`);
  }
  return { entry, content };
}

export async function executeWorkflowArtifactAccessRequests(options: {
  storeRoot: string;
  catalog: WorkflowArtifactCatalog;
  requests: WorkflowArtifactAccessRequest[];
}): Promise<WorkflowArtifactAccessResult[]> {
  const results: WorkflowArtifactAccessResult[] = [];
  for (const request of options.requests) {
    const allowedArtifactClasses = new Set(request.includeArtifactClasses ?? ["canonical"]);
    if (request.operation === "list") {
      results.push({
        requestId: request.requestId,
        operation: request.operation,
        status: "ok",
        artifacts: options.catalog.artifacts.filter((artifact) =>
          allowedArtifactClasses.has(artifact.artifactClass),
        ),
      });
      continue;
    }
    if (!request.artifactId) {
      results.push({
        requestId: request.requestId,
        operation: request.operation,
        status: "invalid_request",
        error: "artifactId is required for search and read operations.",
      });
      continue;
    }
    const loaded = await loadStoredArtifact(options.storeRoot, options.catalog, request.artifactId);
    if (!loaded) {
      results.push({
        requestId: request.requestId,
        operation: request.operation,
        status: "not_found",
        artifactId: request.artifactId,
      });
      continue;
    }
    if (!allowedArtifactClasses.has(loaded.entry.artifactClass)) {
      results.push({
        requestId: request.requestId,
        operation: request.operation,
        status: "invalid_request",
        artifactId: request.artifactId,
        error: `Artifact ${request.artifactId} is classified as ${loaded.entry.artifactClass}; this request permits only ${[
          ...allowedArtifactClasses,
        ].join(", ")}.`,
      });
      continue;
    }
    if (request.operation === "search") {
      if (!request.query) {
        results.push({
          requestId: request.requestId,
          operation: request.operation,
          status: "invalid_request",
          artifactId: request.artifactId,
          error: "query is required for search operations.",
        });
        continue;
      }
      const query = request.query.toLocaleLowerCase();
      let charStart = 0;
      const matches = loaded.content.split(/\r?\n/g).flatMap((line, index) => {
        const lineStart = charStart;
        charStart += line.length + 1;
        return line.toLocaleLowerCase().includes(query)
          ? [{ line: index + 1, charStart: lineStart, text: line }]
          : [];
      });
      results.push({
        requestId: request.requestId,
        operation: request.operation,
        status: "ok",
        artifactId: loaded.entry.id,
        sha256: loaded.entry.sha256,
        matches,
      });
      continue;
    }

    const locator = request.locator ?? { type: "all" as const };
    let selected: string | undefined;
    if (locator.type === "all") {
      selected = loaded.content;
    } else if (locator.type === "line_range") {
      const lines = loaded.content.split(/\r?\n/g);
      const start = Math.max(1, Math.floor(locator.start));
      const end = Math.min(lines.length, Math.max(start, Math.floor(locator.end)));
      selected = lines.slice(start - 1, end).join("\n");
    } else if (locator.type === "char_range") {
      const start = Math.max(0, Math.floor(locator.start));
      const end = Math.min(loaded.content.length, Math.max(start, Math.floor(locator.end)));
      selected = loaded.content.slice(start, end);
    } else if (locator.type === "latex_label") {
      selected = readLatexLabelBlock(loaded.content, locator.value);
    } else if (locator.type === "json_pointer") {
      selected = selectWorkflowJsonPointerContent(loaded.content, locator.value);
    }
    results.push({
      requestId: request.requestId,
      operation: request.operation,
      status: selected === undefined ? "not_found" : "ok",
      artifactId: loaded.entry.id,
      sha256: loaded.entry.sha256,
      locator,
      content: selected,
      error: selected === undefined ? "The requested locator was not found in the immutable artifact." : undefined,
    });
  }
  return results;
}

export function buildWorkflowArtifactCatalogEnvelope(options: {
  catalog: WorkflowArtifactCatalog;
  currentArtifactIds: string[];
  catalogPath: string;
  includeCompleteCatalog?: boolean;
  /**
   * Historical entries that must stay visible in a current-call envelope (the complete
   * bodies behind this call's head windows); they are not current-call ids.
   */
  additionalVisibleArtifactIds?: string[];
}): string {
  const visibleIds = new Set([...options.currentArtifactIds, ...(options.additionalVisibleArtifactIds ?? [])]);
  const visibleArtifacts = options.includeCompleteCatalog
    ? options.catalog.artifacts.filter((artifact) => artifact.artifactClass === "canonical")
    : options.catalog.artifacts.filter(
        (artifact) => visibleIds.has(artifact.id) && artifact.artifactClass === "canonical",
      );
  const historicalArtifacts = options.catalog.artifacts.filter((artifact) => !visibleIds.has(artifact.id));
  const historicalStages = [...historicalArtifacts.reduce((counts, artifact) => {
    const stage = artifact.stage || "[unclassified]";
    counts.set(stage, (counts.get(stage) ?? 0) + 1);
    return counts;
  }, new Map<string, number>()).entries()]
    .map(([stage, artifactCount]) => ({ stage, artifactCount }))
    .sort((left, right) => left.stage.localeCompare(right.stage));
  return JSON.stringify(
    {
      schemaVersion: options.catalog.schemaVersion,
      sessionId: options.catalog.sessionId,
      catalogPath: normalizePathForArtifact(options.catalogPath),
      catalogScope: options.includeCompleteCatalog ? "complete_catalog" : "current_call",
      currentCallArtifactIds: options.currentArtifactIds,
      defaultScientificHandoffClass: "canonical",
      artifacts: visibleArtifacts.map((artifact) => ({
        id: artifact.id,
        label: artifact.label,
        stage: artifact.stage,
        mediaType: artifact.mediaType,
        sourcePath: artifact.sourcePath,
        sha256: artifact.sha256,
        byteLength: artifact.byteLength,
        charCount: artifact.charCount,
        lineCount: artifact.lineCount,
        estimatedTokens: artifact.estimatedTokens,
        required: artifact.required,
        mode: artifact.mode,
        artifactClass: artifact.artifactClass,
        supersedes: artifact.supersedes,
      })),
      historicalCatalog: options.includeCompleteCatalog
        ? undefined
        : {
            artifactCount: historicalArtifacts.length,
            artifactClassCounts: {
              canonical: historicalArtifacts.filter((artifact) => artifact.artifactClass === "canonical").length,
              presentation: historicalArtifacts.filter((artifact) => artifact.artifactClass === "presentation").length,
              history_debug: historicalArtifacts.filter((artifact) => artifact.artifactClass === "history_debug").length,
            },
            stages: historicalStages,
            discovery:
              "Historical artifacts remain immutable and available. Request operation=list only when current-call artifacts do not identify a required historical authority.",
          },
    },
    null,
    2,
  );
}
