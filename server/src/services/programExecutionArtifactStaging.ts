import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readWorkflowArtifactsByIds } from "./workflowArtifactStore.js";

export interface ResolvedProgramExecutionArtifact {
  artifactId: string;
  declaredRelativePath: string;
  expectedSha256: string;
  bytes: Buffer;
  authority: "artifact-store" | "workspace-path" | "workspace-binary-source";
  immutableRelativePath: string;
  storedSourcePath?: string;
  descriptorSha256?: string;
}

export interface StagedProgramExecutionArtifact extends ResolvedProgramExecutionArtifact {
  declaredPathStatus: "written" | "already_exact" | "preserved_conflicting_current";
}

export interface ProgramExecutionManifestDependency {
  artifactId: string;
  declaredPath: string;
  expectedSha256: string;
  sourceManifestArtifactId: string;
  sourcePointer: string;
}

export interface ProgramExecutionRequiredBinding {
  artifactId: string;
  declaredPath: string;
  expectedSha256: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/**
 * Collects every exact execution-time input authorized by the API-authored
 * data manifest and Code Generation Handoff. Both must_read and may_read are
 * staged because the generated package, not local transport code, decides
 * which authorized optional or protected inputs to open and when. This is a
 * transport-only union: it does not infer scientific dependencies, open
 * protected inputs, or choose substitute artifacts.
 */
export function collectProgramExecutionRequiredBindings(options: {
  dataBindingManifest: Record<string, unknown>;
  codeGenerationHandoff: Record<string, unknown>;
}): ProgramExecutionRequiredBinding[] {
  const requiredInputs = options.dataBindingManifest.required_inputs ??
    options.dataBindingManifest.requiredInputs;
  if (!Array.isArray(requiredInputs)) {
    throw new Error("The API-authored Data Binding Manifest does not contain a required_inputs array.");
  }
  const smokeTests = options.codeGenerationHandoff.materialization_smoke_tests ??
    options.codeGenerationHandoff.materializationSmokeTests ?? [];
  if (!Array.isArray(smokeTests)) {
    throw new Error("The API-authored Code Generation Handoff materialization_smoke_tests field is not an array.");
  }
  const mustRead = options.codeGenerationHandoff.must_read ?? options.codeGenerationHandoff.mustRead ?? [];
  if (!Array.isArray(mustRead)) {
    throw new Error("The API-authored Code Generation Handoff must_read field is not an array.");
  }
  const mayRead = options.codeGenerationHandoff.may_read ?? options.codeGenerationHandoff.mayRead ?? [];
  if (!Array.isArray(mayRead)) {
    throw new Error("The API-authored Code Generation Handoff may_read field is not an array.");
  }

  const bindings = new Map<string, ProgramExecutionRequiredBinding>();
  const append = (rawEntry: unknown, label: string, index: number): void => {
    const entry = asRecord(rawEntry);
    const artifactId = String(entry.artifactId ?? entry.artifact_id ?? "").trim();
    const declaredPath = String(entry.path ?? entry.sourcePath ?? entry.source_path ?? "").trim();
    const expectedSha256 = String(entry.sha256 ?? "").trim().toLowerCase();
    // An Artifact Store entry without a portable source path (an engine-embedded
    // transport artifact) is still an exact immutable binding: the resolver stages it
    // by artifactId + SHA-256 under a synthetic path. Only the identity is mandatory.
    if (!artifactId || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
      throw new Error(`${label}[${index}] must provide artifactId and an exact SHA-256.`);
    }
    const current = bindings.get(artifactId);
    if (current) {
      if (
        current.declaredPath.replace(/\\/g, "/") !== declaredPath.replace(/\\/g, "/") ||
        current.expectedSha256 !== expectedSha256
      ) {
        throw new Error(`Conflicting execution bindings were declared for artifact ${artifactId}.`);
      }
      return;
    }
    bindings.set(artifactId, { artifactId, declaredPath, expectedSha256 });
  };

  requiredInputs.forEach((entry, index) => append(entry, "required_inputs", index));
  smokeTests.forEach((entry, index) => append(entry, "materialization_smoke_tests", index));
  mustRead.forEach((entry, index) => append(entry, "must_read", index));
  mayRead.forEach((entry, index) => append(entry, "may_read", index));
  return [...bindings.values()];
}

/**
 * Expands transport dependencies that an API-authored materialization manifest
 * names with an exact relative path and SHA-256. This is deliberately limited
 * to the materialization-manifest schema: it moves declared bytes into the
 * isolated execution directory without interpreting their scientific meaning.
 */
export function discoverProgramExecutionManifestDependencies(options: {
  artifactId: string;
  bytes: Buffer;
}): ProgramExecutionManifestDependency[] {
  let root: unknown;
  try {
    root = JSON.parse(options.bytes.toString("utf8").replace(/^\uFEFF/, ""));
  } catch {
    return [];
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) return [];
  const schemaVersion = String((root as Record<string, unknown>).schemaVersion ?? "").trim();
  if (!/^autophysicist-materialization-[a-z0-9-]*manifest-v\d+$/i.test(schemaVersion)) {
    return [];
  }

  const dependencies: ProgramExecutionManifestDependency[] = [];
  const visit = (value: unknown, pointer: string): void => {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => visit(entry, `${pointer}/${index}`));
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const keysByLower = new Map(Object.keys(record).map((key) => [key.toLowerCase(), key]));
    for (const [key, rawPath] of Object.entries(record)) {
      if (!key.toLowerCase().endsWith("path") || typeof rawPath !== "string") continue;
      const stem = key.slice(0, -4);
      const hashKey = keysByLower.get(`${stem}sha256`.toLowerCase());
      const rawHash = hashKey ? record[hashKey] : undefined;
      const declaredPath = rawPath.trim();
      const expectedSha256 = typeof rawHash === "string" ? rawHash.trim().toLowerCase() : "";
      if (!declaredPath || !/^[a-f0-9]{64}$/.test(expectedSha256)) continue;
      const sourcePointer = `${pointer}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`;
      const dependencyId = createHash("sha256")
        .update(JSON.stringify({
          sourceManifestArtifactId: options.artifactId,
          sourcePointer,
          declaredPath,
          expectedSha256,
        }), "utf8")
        .digest("hex")
        .slice(0, 24);
      dependencies.push({
        artifactId: `materialization-dependency-${dependencyId}`,
        declaredPath,
        expectedSha256,
        sourceManifestArtifactId: options.artifactId,
        sourcePointer,
      });
    }
    for (const [key, child] of Object.entries(record)) {
      const escapedKey = key.replace(/~/g, "~0").replace(/\//g, "~1");
      visit(child, `${pointer}/${escapedKey}`);
    }
  };
  visit(root, "");

  const unique = new Map<string, ProgramExecutionManifestDependency>();
  for (const dependency of dependencies) {
    unique.set(`${dependency.declaredPath}\u0000${dependency.expectedSha256}`, dependency);
  }
  return [...unique.values()];
}

function sha256Bytes(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const BINARY_ATTACHMENT_DESCRIPTOR_PREFIX =
  "[BINARY ATTACHMENT METADATA ONLY; RAW BYTES OMITTED FROM MODEL CONTEXT]";

interface BinaryAttachmentDescriptor {
  fileName: string;
  byteSize: number;
  sha256: string;
}

function parseBinaryAttachmentDescriptor(content: string): BinaryAttachmentDescriptor | undefined {
  if (!content.startsWith(BINARY_ATTACHMENT_DESCRIPTOR_PREFIX)) return undefined;
  const fileName = /^File name:\s*(.+)$/im.exec(content)?.[1]?.trim();
  const byteSizeText = /^Byte size:\s*(\d+)$/im.exec(content)?.[1];
  const sha256 = /^SHA-256:\s*([a-f0-9]{64})$/im.exec(content)?.[1]?.toLowerCase();
  const byteSize = Number(byteSizeText);
  if (!fileName || !Number.isSafeInteger(byteSize) || byteSize < 0 || !sha256) {
    throw new Error("Malformed binary attachment descriptor in the Artifact Store.");
  }
  return { fileName, byteSize, sha256 };
}

function isConcreteRelativeSourcePath(candidate?: string): candidate is string {
  const normalized = candidate?.trim();
  return Boolean(
    normalized &&
      !normalized.includes("://") &&
      !path.isAbsolute(normalized),
  );
}

function binarySourceCandidates(options: {
  workspaceRoot: string;
  sessionId: string;
  declaredRelativePath?: string;
  storedSourcePath?: string;
}): string[] {
  const relativeCandidates = new Set<string>();
  const add = (candidate?: string) => {
    if (!isConcreteRelativeSourcePath(candidate)) return;
    try {
      relativeCandidates.add(normalizeSafeRelativePath(candidate));
    } catch {
      // Unsafe source hints are ignored; the declared binding still fails closed.
    }
  };
  add(options.declaredRelativePath);
  add(options.storedSourcePath);
  for (const candidate of [...relativeCandidates]) {
    if (!candidate.toLowerCase().startsWith("autophysicist-output/")) {
      add(path.posix.join("autophysicist-output", candidate));
    }
    if (candidate.startsWith(`${options.sessionId}/`)) {
      add(path.posix.join("autophysicist-output", candidate));
    }
  }
  return [...relativeCandidates].map((candidate) =>
    resolveInside(options.workspaceRoot, candidate, "Binary program input path"),
  );
}

async function readBinaryAttachmentSource(options: {
  workspaceRoot: string;
  sessionId: string;
  declaredRelativePath?: string;
  storedSourcePath?: string;
  descriptor: BinaryAttachmentDescriptor;
}): Promise<{ bytes?: Buffer; sourcePath?: string; issue?: string }> {
  const issues: string[] = [];
  for (const candidate of binarySourceCandidates(options)) {
    try {
      const stat = await fs.stat(candidate);
      if (!stat.isFile()) {
        issues.push(`${candidate}: not a file`);
        continue;
      }
      if (stat.size !== options.descriptor.byteSize) {
        issues.push(`${candidate}: byte size ${stat.size}`);
        continue;
      }
      const bytes = await fs.readFile(candidate);
      const actualSha256 = sha256Bytes(bytes);
      if (actualSha256 !== options.descriptor.sha256) {
        issues.push(`${candidate}: SHA-256 ${actualSha256}`);
        continue;
      }
      return { bytes, sourcePath: candidate };
    } catch (error) {
      issues.push(`${candidate}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return {
    issue: issues.length
      ? issues.join("; ")
      : "no concrete safe source path was available for the binary descriptor",
  };
}

function normalizeSafeRelativePath(declaredPath: string): string {
  const normalized = declaredPath.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (
    !normalized ||
    normalized === "." ||
    normalized.includes("\0") ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(declaredPath.trim()) ||
    path.isAbsolute(declaredPath)
  ) {
    throw new Error(`Unsafe program input path: ${declaredPath || "<empty>"}.`);
  }
  return normalized;
}

function isMissingDeclaredPath(declaredPath: string): boolean {
  const normalized = declaredPath.trim();
  return ["", ".", "./", ".\\"].includes(normalized) ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/.test(normalized);
}

function resolveInside(root: string, relativePath: string, label: string): string {
  const resolved = path.resolve(root, ...relativePath.split("/"));
  const relativeFromRoot = path.relative(root, resolved);
  if (relativeFromRoot.startsWith("..") || path.isAbsolute(relativeFromRoot)) {
    throw new Error(`${label} escapes its allowed root: ${relativePath}.`);
  }
  return resolved;
}

function safeArtifactSegment(artifactId: string, sha256: string): string {
  const readable = artifactId.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96) || "artifact";
  return `${readable}-${sha256.slice(0, 16)}`;
}

function immutableArtifactRelativePath(artifactId: string, declaredPath: string, sha256: string): string {
  const baseName = path.posix.basename(declaredPath).replace(/[^A-Za-z0-9._-]+/g, "-") || "artifact.txt";
  return `.autophysicist-artifacts/sources/${safeArtifactSegment(artifactId, sha256)}/${baseName}`;
}

function syntheticDeclaredRelativePath(artifactId: string, sha256: string): string {
  return `.autophysicist-artifacts/inputs/${safeArtifactSegment(artifactId, sha256)}.txt`;
}

async function readHashValidWorkspacePath(
  workspaceRoot: string,
  declaredRelativePath: string,
  expectedSha256: string,
): Promise<{ bytes?: Buffer; issue?: string }> {
  const absolutePath = resolveInside(workspaceRoot, declaredRelativePath, "Program input path");
  try {
    const stat = await fs.stat(absolutePath);
    if (!stat.isFile()) return { issue: "resolved workspace path is not a file" };
    const bytes = await fs.readFile(absolutePath);
    const actualSha256 = sha256Bytes(bytes);
    if (actualSha256 !== expectedSha256) {
      return { issue: `workspace path SHA-256 is ${actualSha256}` };
    }
    return { bytes };
  } catch (error) {
    return { issue: error instanceof Error ? error.message : String(error) };
  }
}

export async function resolveProgramExecutionArtifact(options: {
  workspaceRoot: string;
  sessionId: string;
  artifactId: string;
  declaredPath: string;
  expectedSha256: string;
}): Promise<ResolvedProgramExecutionArtifact> {
  const artifactId = options.artifactId.trim();
  const expectedSha256 = options.expectedSha256.trim().toLowerCase();
  if (!artifactId || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
    throw new Error(`Malformed immutable program input binding for ${artifactId || "<missing artifact id>"}.`);
  }
  const declaredRelativePath = isMissingDeclaredPath(options.declaredPath)
    ? undefined
    : normalizeSafeRelativePath(options.declaredPath);

  let storeIssue = "Artifact Store lookup was not attempted";
  try {
    const [loaded] = await readWorkflowArtifactsByIds({
      workspacePath: options.workspaceRoot,
      sessionId: options.sessionId,
      artifactIds: [artifactId],
      // Program Execution receives this exact ID and SHA-256 from the accepted
      // API-authored package manifest. A historical artifact explicitly bound
      // there is immutable repair evidence, not a locally promoted authority.
      // Keep presentation artifacts excluded, but do not let the local catalog
      // class override the API's exact repair-evidence selection.
      allowedArtifactClasses: ["canonical", "history_debug"],
    });
    if (loaded) {
      const entrySha256 = loaded.entry.sha256.toLowerCase();
      const bytes = Buffer.from(loaded.content, "utf8");
      const contentSha256 = sha256Bytes(bytes);
      if (entrySha256 === expectedSha256 && contentSha256 === expectedSha256) {
        const binaryDescriptor = parseBinaryAttachmentDescriptor(loaded.content);
        if (binaryDescriptor) {
          const binarySource = await readBinaryAttachmentSource({
            workspaceRoot: options.workspaceRoot,
            sessionId: options.sessionId,
            declaredRelativePath,
            storedSourcePath: loaded.entry.sourcePath,
            descriptor: binaryDescriptor,
          });
          if (binarySource.bytes) {
            const stagedRelativePath = declaredRelativePath
              ?? syntheticDeclaredRelativePath(artifactId, binaryDescriptor.sha256);
            return {
              artifactId,
              declaredRelativePath: stagedRelativePath,
              expectedSha256: binaryDescriptor.sha256,
              bytes: binarySource.bytes,
              authority: "workspace-binary-source",
              immutableRelativePath: immutableArtifactRelativePath(
                artifactId,
                stagedRelativePath,
                binaryDescriptor.sha256,
              ),
              storedSourcePath: binarySource.sourcePath,
              descriptorSha256: expectedSha256,
            };
          }
          storeIssue =
            `Artifact Store descriptor was valid, but its raw binary source was unavailable or invalid: ` +
            (binarySource.issue || "unknown binary source error");
        } else {
        const stagedRelativePath = declaredRelativePath
          ?? syntheticDeclaredRelativePath(artifactId, expectedSha256);
        return {
          artifactId,
          declaredRelativePath: stagedRelativePath,
          expectedSha256,
          bytes,
          authority: "artifact-store",
          immutableRelativePath: immutableArtifactRelativePath(artifactId, stagedRelativePath, expectedSha256),
          storedSourcePath: loaded.entry.sourcePath,
        };
        }
      }
      if (!storeIssue.startsWith("Artifact Store descriptor was valid")) {
        storeIssue = `Artifact Store SHA-256 is ${entrySha256}; loaded UTF-8 content SHA-256 is ${contentSha256}`;
      }
    } else {
      storeIssue = "Artifact Store returned no object";
    }
  } catch (error) {
    storeIssue = error instanceof Error ? error.message : String(error);
  }

  if (!declaredRelativePath) {
    throw new Error(
      `Required program input ${artifactId} could not be resolved by immutable identity. ` +
        `Artifact Store: ${storeIssue}. Workspace fallback: no concrete relative path was declared.`,
    );
  }

  const workspaceCandidate = await readHashValidWorkspacePath(
    options.workspaceRoot,
    declaredRelativePath,
    expectedSha256,
  );
  if (workspaceCandidate.bytes) {
    return {
      artifactId,
      declaredRelativePath,
      expectedSha256,
      bytes: workspaceCandidate.bytes,
      authority: "workspace-path",
      immutableRelativePath: immutableArtifactRelativePath(artifactId, declaredRelativePath, expectedSha256),
    };
  }

  throw new Error(
    `Required program input ${artifactId} could not be resolved by immutable identity. ` +
      `Artifact Store: ${storeIssue}. Workspace fallback: ${workspaceCandidate.issue || "unavailable"}.`,
  );
}

export async function stageProgramExecutionArtifact(options: {
  validationDirectory: string;
  resolved: ResolvedProgramExecutionArtifact;
}): Promise<StagedProgramExecutionArtifact> {
  const immutablePath = resolveInside(
    options.validationDirectory,
    options.resolved.immutableRelativePath,
    "Immutable program input alias",
  );
  await fs.mkdir(path.dirname(immutablePath), { recursive: true });
  await fs.writeFile(immutablePath, options.resolved.bytes);

  const declaredTargetPath = resolveInside(
    options.validationDirectory,
    options.resolved.declaredRelativePath,
    "Declared program input staging path",
  );
  let declaredPathStatus: StagedProgramExecutionArtifact["declaredPathStatus"];
  try {
    const currentBytes = await fs.readFile(declaredTargetPath);
    if (sha256Bytes(currentBytes) === options.resolved.expectedSha256) {
      declaredPathStatus = "already_exact";
    } else {
      // A mutable path can represent only one revision. Preserve the current
      // staged file and expose every historical revision through its immutable alias.
      declaredPathStatus = "preserved_conflicting_current";
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await fs.mkdir(path.dirname(declaredTargetPath), { recursive: true });
    await fs.writeFile(declaredTargetPath, options.resolved.bytes);
    declaredPathStatus = "written";
  }

  return {
    ...options.resolved,
    declaredPathStatus,
  };
}
