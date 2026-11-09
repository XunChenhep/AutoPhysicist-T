// Code Generation checkpoint persistence across retries and the bounded mechanical
// repair round. Nothing here reads scientific content: the cache copies the API-authored
// checkpoint files byte for byte under a directory keyed by the engine's own input
// fingerprint, every reader still runs the existing schemaVersion + fingerprint gates and
// the existing re-parse before a file is reused, and the repair message carries only the
// engine validator's defect lines, engine counts, and the rejected response verbatim.

import fs from "node:fs/promises";
import path from "node:path";

/** Dot-prefixed so run-scoped promotion never collects it as a program file. */
export const CODE_GENERATION_CHECKPOINT_CACHE_DIRECTORY_NAME = ".code-generation-checkpoints";
export const CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME = "checkpoint-cache.json";
export const CODE_GENERATION_CHECKPOINT_CACHE_SCHEMA_VERSION =
  "autophysicist-code-generation-checkpoint-cache-v1";
export const CODE_GENERATION_CHECKPOINT_REUSE_ENV = "AP_CODEGEN_CHECKPOINT_REUSE";
export const CODE_GENERATION_MANIFEST_CHECKPOINT_FILE_NAME = "package-manifest.json";
export const CODE_GENERATION_MANIFEST_REVISION_REQUIRED_FILE_NAME =
  "package-manifest-revision-required.json";
export const CODE_GENERATION_MANIFEST_REJECTED_FILE_NAME = "package-manifest.rejected.json";
export const CODE_GENERATION_INTEGRATION_REVIEW_REJECTED_SCHEMA_VERSION =
  "autophysicist-code-integration-review-rejected-v1";
export const CODE_GENERATION_MANIFEST_REJECTED_SCHEMA_VERSION =
  "autophysicist-code-package-manifest-rejected-v1";

/** `AP_CODEGEN_CHECKPOINT_REUSE=0` is the only off switch; every other value keeps reuse on. */
export function isCodeGenerationCheckpointReuseEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[CODE_GENERATION_CHECKPOINT_REUSE_ENV] ?? "").trim() !== "0";
}

/** `<canonical>/program/.code-generation-checkpoints/<inputFingerprint[:24]>`. */
export function resolveCodeGenerationCheckpointCacheRoot(
  canonicalOutputRoot: string,
  inputFingerprint: string,
): string {
  return path.join(
    canonicalOutputRoot,
    "program",
    CODE_GENERATION_CHECKPOINT_CACHE_DIRECTORY_NAME,
    inputFingerprint.slice(0, 24),
  );
}

/** Name of the rejected-review sidecar written next to `integration-review-00N.json`. */
export function integrationReviewRejectedSidecarFileName(reviewRound: number): string {
  return `integration-review-${String(reviewRound).padStart(3, "0")}.rejected.json`;
}

export interface CodeGenerationCheckpointCacheIndex {
  schemaVersion: string;
  inputFingerprint: string;
  sessionId: string;
  fileCount: number;
  updatedAt: string;
}

export interface CodeGenerationCheckpointCacheRestoreResult {
  restored: boolean;
  fileCount: number;
  reason:
    | "restored"
    | "reuse_disabled"
    | "pending_checkpoint_present"
    | "no_cache"
    | "cache_index_mismatch";
}

export interface CodeGenerationCheckpointCachePersistResult {
  persisted: boolean;
  fileCount: number;
  reason: "persisted" | "reuse_disabled" | "no_checkpoints";
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.stat(target);
    return true;
  } catch {
    return false;
  }
}

async function countFiles(root: string, skipNames: ReadonlySet<string>): Promise<number> {
  let count = 0;
  const visit = async (directory: string): Promise<void> => {
    const children = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const child of children) {
      if (child.isDirectory()) {
        await visit(path.join(directory, child.name));
      } else if (child.isFile() && !(directory === root && skipNames.has(child.name))) {
        count += 1;
      }
    }
  };
  await visit(root);
  return count;
}

/**
 * Copy the persisted checkpoint subtree for this exact input fingerprint into the run's
 * (usually run-scoped pending) checkpoint root when that root carries no package-manifest
 * checkpoint of its own. Existing files in the checkpoint root are never overwritten, the
 * cache index must name the same full input fingerprint, and every copied checkpoint still
 * passes the caller's schemaVersion, fingerprint, and re-parse gates before reuse.
 */
export async function restoreCodeGenerationCheckpointCache(options: {
  cacheRoot: string;
  checkpointRoot: string;
  inputFingerprint: string;
  env?: NodeJS.ProcessEnv;
}): Promise<CodeGenerationCheckpointCacheRestoreResult> {
  if (!isCodeGenerationCheckpointReuseEnabled(options.env)) {
    return { restored: false, fileCount: 0, reason: "reuse_disabled" };
  }
  if (await pathExists(path.join(options.checkpointRoot, CODE_GENERATION_MANIFEST_CHECKPOINT_FILE_NAME))) {
    return { restored: false, fileCount: 0, reason: "pending_checkpoint_present" };
  }
  const indexPath = path.join(options.cacheRoot, CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME);
  let index: Partial<CodeGenerationCheckpointCacheIndex> | undefined;
  try {
    index = JSON.parse(await fs.readFile(indexPath, "utf8")) as Partial<CodeGenerationCheckpointCacheIndex>;
  } catch {
    return { restored: false, fileCount: 0, reason: "no_cache" };
  }
  if (
    index?.schemaVersion !== CODE_GENERATION_CHECKPOINT_CACHE_SCHEMA_VERSION ||
    index.inputFingerprint !== options.inputFingerprint
  ) {
    return { restored: false, fileCount: 0, reason: "cache_index_mismatch" };
  }
  const resolvedIndexPath = path.resolve(indexPath);
  await fs.mkdir(options.checkpointRoot, { recursive: true });
  await fs.cp(options.cacheRoot, options.checkpointRoot, {
    recursive: true,
    force: false,
    errorOnExist: false,
    preserveTimestamps: true,
    filter: (source) => path.resolve(source) !== resolvedIndexPath,
  });
  const fileCount = await countFiles(
    options.cacheRoot,
    new Set([CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME]),
  );
  return { restored: fileCount > 0, fileCount, reason: fileCount > 0 ? "restored" : "no_cache" };
}

/**
 * Copy the run's checkpoint subtree into the persistent cache for this input fingerprint.
 * Runs on every exit of package authoring (success or failure) so a closure failure after
 * a manifest or whole-package response never sends the operator's retry back to a fresh
 * root. Files are overwritten by the newer run; the cache index records the full
 * fingerprint the directory name abbreviates.
 */
export async function persistCodeGenerationCheckpointCache(options: {
  checkpointRoot: string;
  cacheRoot: string;
  inputFingerprint: string;
  sessionId: string;
  env?: NodeJS.ProcessEnv;
}): Promise<CodeGenerationCheckpointCachePersistResult> {
  if (!isCodeGenerationCheckpointReuseEnabled(options.env)) {
    return { persisted: false, fileCount: 0, reason: "reuse_disabled" };
  }
  if (!(await pathExists(options.checkpointRoot))) {
    return { persisted: false, fileCount: 0, reason: "no_checkpoints" };
  }
  await fs.mkdir(options.cacheRoot, { recursive: true });
  await fs.cp(options.checkpointRoot, options.cacheRoot, {
    recursive: true,
    force: true,
    preserveTimestamps: true,
  });
  const fileCount = await countFiles(options.cacheRoot, new Set([CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME]));
  const index: CodeGenerationCheckpointCacheIndex = {
    schemaVersion: CODE_GENERATION_CHECKPOINT_CACHE_SCHEMA_VERSION,
    inputFingerprint: options.inputFingerprint,
    sessionId: options.sessionId,
    fileCount,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(
    path.join(options.cacheRoot, CODE_GENERATION_CHECKPOINT_CACHE_INDEX_FILE_NAME),
    `${JSON.stringify(index, null, 2)}\n`,
    "utf8",
  );
  return { persisted: true, fileCount, reason: "persisted" };
}

export interface CodeGenerationRejectedAttempt {
  attempt: number;
  modelId: string;
  modelLabel: string;
  issues: string[];
  rawResponse: string;
  rejectedAt: string;
}

/**
 * Append one rejected attempt to a stage's rejected-response sidecar. The sidecar keeps
 * the header fields the caller supplies (schema, fingerprints, engine counts) and an
 * `attempts` array so the repair round never overwrites the first rejected response.
 * Best effort: the rejection itself is the stage outcome and a sidecar write failure must
 * never mask it, so the function returns undefined instead of throwing.
 */
export async function appendCodeGenerationRejectedSidecar(
  filePath: string,
  header: Record<string, unknown> & { schemaVersion: string },
  attempt: CodeGenerationRejectedAttempt,
): Promise<string | undefined> {
  try {
    let attempts: CodeGenerationRejectedAttempt[] = [];
    try {
      const existing = JSON.parse(await fs.readFile(filePath, "utf8")) as {
        schemaVersion?: unknown;
        attempts?: unknown;
      };
      if (existing.schemaVersion === header.schemaVersion && Array.isArray(existing.attempts)) {
        attempts = existing.attempts as CodeGenerationRejectedAttempt[];
      }
    } catch {
      // A missing or foreign sidecar starts a fresh attempts list.
    }
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(
      filePath,
      `${JSON.stringify({ ...header, attempts: [...attempts, attempt] }, null, 2)}\n`,
      "utf8",
    );
    return filePath;
  } catch {
    return undefined;
  }
}

/**
 * Split a closure-validator error message (`<label>:\n- issue\n- issue`) into its issue
 * lines. A message without the list form is one issue.
 */
export function parseCodeGenerationClosureIssueLines(message: string): string[] {
  const lines = message.split(/\r?\n/);
  const issues = lines
    .filter((line) => line.startsWith("- "))
    .map((line) => line.slice(2).trim())
    .filter(Boolean);
  if (issues.length) return [...new Set(issues)];
  const single = message.trim();
  return single ? [single] : [];
}

export interface CodeGenerationUnresolvedIssueCount {
  path: string;
  unresolvedIssueCount: number;
}

/** Engine counts only: one row per module-generation record, in record order. */
export function summarizeCodeGenerationUnresolvedIssueCounts(
  moduleRecords: ReadonlyArray<{ path: string; unresolvedIssues?: ReadonlyArray<unknown> }>,
): CodeGenerationUnresolvedIssueCount[] {
  return moduleRecords.map((record) => ({
    path: record.path,
    unresolvedIssueCount: Array.isArray(record.unresolvedIssues)
      ? record.unresolvedIssues.filter((entry) => typeof entry === "string" && entry.trim()).length
      : 0,
  }));
}

/**
 * Neutral guidance for the one mechanical repair of an integration review: the engine's
 * per-module unresolved-issue counts and the mechanical validity rule. It names no verdict.
 */
export function buildCodeGenerationIntegrationReviewRepairGuidance(
  counts: ReadonlyArray<CodeGenerationUnresolvedIssueCount>,
): string[] {
  return [
    `Engine-recorded module-generation records (engine counts, not judgements): ${JSON.stringify(counts)}`,
    "status=passed is mechanically invalid while any listed unresolvedIssueCount is non-zero or any moduleFindings[].unresolvedIssues is non-empty. The API decides between status=needs_revision (name each affected declared module in moduleRevisions with complete instructions, or set manifestRevisionRequired=true with complete manifestRevisionInstructions) and status=blocked_upstream (one exact accepted upstreamRepairRouteId with its byte-faithful route label).",
    "moduleFindings must contain exactly one entry per manifest module path and no other path; outputs, outputObligationMappings, and entryPoint must copy the manifest values byte-for-byte; integrationChecks must carry exactly one structured check per manifest.contractCoverage entry.",
  ];
}

/**
 * Neutral guidance for the one mechanical repair of a package manifest: the engine's
 * available Artifact Store ID set and the exact-set rules the validator enforces.
 */
export function buildCodeGenerationManifestRepairGuidance(options: {
  availableArtifactIds: ReadonlyArray<string>;
}): string[] {
  return [
    `Available Artifact Store IDs for modules[].requiredArtifactIds (engine-enumerated exact set): ${
      options.availableArtifactIds.length ? options.availableArtifactIds.join(", ") : "[none]"
    }`,
    "modules[].path must equal the accepted codeGenerationHandoff.required_code_modules set exactly; manifest.outputs must equal the accepted output_contract path set exactly; contractCoverage must contain exactly one entry per expected coverage key; every programStepContracts row must copy its accepted step's required inputs and acceptance checks byte-for-byte.",
  ];
}

/**
 * The single repair message appended after the original stage prompt. It is a structural
 * repair round: the validator's defect lines verbatim, the caller's neutral guidance, and
 * the rejected response verbatim so the API corrects its own artifact instead of authoring
 * a new one from scratch.
 */
export function buildCodeGenerationMechanicalRepairMessage(options: {
  stageLabel: string;
  issues: ReadonlyArray<string>;
  rejectedResponse: string;
  guidance?: ReadonlyArray<string>;
}): string {
  return [
    `Mechanical validation rejected the previous ${options.stageLabel} response. This is a structural repair round, not a new scientific review: return the complete corrected JSON object only, in the same schema, preserving every judgement the defect list does not name.`,
    `Mechanical defects (engine validator output, verbatim):\n${
      options.issues.length ? options.issues.map((issue) => `- ${issue}`).join("\n") : "- [no defect text was captured]"
    }`,
    ...(options.guidance ?? []),
    `Previous response (verbatim, for correction):\n${options.rejectedResponse}`,
  ].join("\n\n");
}
