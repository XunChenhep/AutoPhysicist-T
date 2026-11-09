import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { WorkflowArtifactReadLocator } from "./workflowArtifactStore.js";

export interface RequiredScientificStateArtifactReadContract {
  artifactId: string;
  locator: WorkflowArtifactReadLocator;
}

export interface ApiAuthoredScientificStatePack {
  schemaVersion: "autophysicist-scientific-state-v1";
  targetStage: string;
  researchTarget: Record<string, unknown> | null;
  activeClaims: unknown[];
  equations: unknown[];
  dataAssets: unknown[];
  constraints: unknown[];
  unresolvedIssues: unknown[];
  requiredReads: unknown[];
  coverage: {
    consideredArtifactIds: string[];
    deferredArtifacts: Array<{ artifactId: string; reason: string }>;
    requiredArtifactBlockers?: Array<{
      artifactId: string;
      reason: string;
      stageImpact: string;
    }>;
    conflicts: unknown[];
  };
  [key: string]: unknown;
}

export interface StoredScientificStatePack {
  schemaVersion: "autophysicist-stored-scientific-state-v1";
  packId: string;
  sessionId: string;
  targetStage: string;
  createdAt: string;
  previousPackId?: string;
  stageContractSha256?: string;
  basedOnArtifactIds: string[];
  sha256: string;
  apiAuthoredState: ApiAuthoredScientificStatePack;
}

export interface StoredScientificStatePackExpectations {
  sessionId: string;
  targetStage: string;
  stageContractSha256?: string;
  basedOnArtifactIds?: string[];
}

const statePackLocks = new Map<string, Promise<void>>();

function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sanitizeFilePart(value: string): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "scientific-state"
  );
}

function resolveStatePackRoot(workspacePath: string, sessionId: string): string {
  return path.join(path.resolve(workspacePath), "autophysicist-output", sessionId, "state-packs");
}

function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return Boolean(relative) && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

function exactStringSetMatches(actual: unknown, expected: string[]): boolean {
  if (!Array.isArray(actual) || !actual.every((entry) => typeof entry === "string")) return false;
  const actualUnique = [...new Set(actual)];
  const expectedUnique = [...new Set(expected)];
  return actualUnique.length === actual.length &&
    actualUnique.length === expectedUnique.length &&
    expectedUnique.every((entry) => actualUnique.includes(entry));
}

export function collectStoredScientificStatePackIntegrityIssues(
  value: unknown,
  expected: StoredScientificStatePackExpectations,
): string[] {
  const issues: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return ["stored Scientific State Pack must be an object"];
  }
  const pack = value as Partial<StoredScientificStatePack>;
  if (pack.schemaVersion !== "autophysicist-stored-scientific-state-v1") {
    issues.push("stored Scientific State Pack schemaVersion is invalid");
  }
  if (typeof pack.packId !== "string" || !pack.packId.trim()) {
    issues.push("stored Scientific State Pack packId is missing");
  }
  if (pack.sessionId !== expected.sessionId) {
    issues.push("stored Scientific State Pack sessionId does not match the current session");
  }
  if (pack.targetStage !== expected.targetStage) {
    issues.push("stored Scientific State Pack targetStage does not match the current stage");
  }
  const parsedState = parseApiAuthoredScientificStatePack(pack.apiAuthoredState);
  if (!parsedState) {
    issues.push("stored Scientific State Pack API-authored state is malformed");
  } else if (parsedState.targetStage !== expected.targetStage) {
    issues.push("stored Scientific State Pack API-authored targetStage does not match the current stage");
  }
  if (
    expected.stageContractSha256 !== undefined &&
    pack.stageContractSha256 !== expected.stageContractSha256
  ) {
    issues.push("stored Scientific State Pack stage contract SHA-256 does not match");
  }
  if (
    expected.basedOnArtifactIds &&
    !exactStringSetMatches(pack.basedOnArtifactIds, expected.basedOnArtifactIds)
  ) {
    issues.push("stored Scientific State Pack artifact identity set does not match");
  }
  if (
    parsedState &&
    (typeof pack.sha256 !== "string" || pack.sha256 !== sha256Text(JSON.stringify(parsedState)))
  ) {
    issues.push("stored Scientific State Pack API-authored state SHA-256 does not match");
  }
  return issues;
}

export async function loadValidatedScientificStatePackFromPath(options: {
  workspacePath: string;
  filePath: string;
  expected: StoredScientificStatePackExpectations;
}): Promise<StoredScientificStatePack | undefined> {
  const root = resolveStatePackRoot(options.workspacePath, options.expected.sessionId);
  const candidate = path.resolve(options.filePath);
  if (!isPathInside(root, candidate) || path.extname(candidate).toLowerCase() !== ".json") {
    return undefined;
  }
  try {
    const parsed = JSON.parse(await fs.readFile(candidate, "utf8")) as unknown;
    return collectStoredScientificStatePackIntegrityIssues(parsed, options.expected).length
      ? undefined
      : parsed as StoredScientificStatePack;
  } catch {
    return undefined;
  }
}

async function withStatePackLock<T>(root: string, task: () => Promise<T>): Promise<T> {
  const previous = statePackLocks.get(root) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => gate);
  statePackLocks.set(root, queued);
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (statePackLocks.get(root) === queued) {
      statePackLocks.delete(root);
    }
  }
}

export function parseApiAuthoredScientificStatePack(value: unknown): ApiAuthoredScientificStatePack | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== "autophysicist-scientific-state-v1") return undefined;
  if (typeof record.targetStage !== "string" || !record.targetStage.trim()) return undefined;
  if (record.researchTarget !== null && (!record.researchTarget || typeof record.researchTarget !== "object" || Array.isArray(record.researchTarget))) {
    return undefined;
  }
  for (const field of [
    "activeClaims",
    "equations",
    "dataAssets",
    "constraints",
    "unresolvedIssues",
    "requiredReads",
  ] as const) {
    if (!Array.isArray(record[field])) return undefined;
  }
  const coverageRecord =
    record.coverage && typeof record.coverage === "object" && !Array.isArray(record.coverage)
      ? (record.coverage as Record<string, unknown>)
      : undefined;
  if (!coverageRecord) return undefined;
  if (
    !Array.isArray(coverageRecord.consideredArtifactIds) ||
    !coverageRecord.consideredArtifactIds.every((entry) => typeof entry === "string") ||
    !Array.isArray(coverageRecord.deferredArtifacts) ||
    !Array.isArray(coverageRecord.conflicts)
  ) {
    return undefined;
  }
  for (const entry of coverageRecord.deferredArtifacts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    const item = entry as Record<string, unknown>;
    if (typeof item.artifactId !== "string" || typeof item.reason !== "string") return undefined;
  }
  if (coverageRecord.requiredArtifactBlockers !== undefined) {
    if (!Array.isArray(coverageRecord.requiredArtifactBlockers)) return undefined;
    for (const entry of coverageRecord.requiredArtifactBlockers) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
      const item = entry as Record<string, unknown>;
      if (
        typeof item.artifactId !== "string" ||
        !item.artifactId.trim() ||
        typeof item.reason !== "string" ||
        !item.reason.trim() ||
        typeof item.stageImpact !== "string" ||
        !item.stageImpact.trim()
      ) {
        return undefined;
      }
    }
  }
  return record as unknown as ApiAuthoredScientificStatePack;
}

export function findUncoveredScientificStateArtifacts(
  pack: ApiAuthoredScientificStatePack,
  expectedArtifactIds: string[],
  /** Ids whose classification also covers an expected id (a head window's complete-body id). */
  coveredByAliasIds: Record<string, string[]> = {},
): string[] {
  const covered = new Set([
    ...pack.coverage.consideredArtifactIds,
    ...pack.coverage.deferredArtifacts.map((entry) => entry.artifactId),
  ]);
  return [...new Set(expectedArtifactIds)].filter(
    (artifactId) => !covered.has(artifactId) && !(coveredByAliasIds[artifactId] ?? []).some((alias) => covered.has(alias)),
  );
}

export function findRequiredScientificStateArtifactAccessGaps(
  pack: ApiAuthoredScientificStatePack,
  requiredArtifactIds: string[],
  /**
   * Ids whose exact read (or explicit blocker) also satisfies a required id: a head-window
   * entry is satisfied by a read of the Artifact Store id holding its complete body.
   */
  satisfiedByAliasIds: Record<string, string[]> = {},
): string[] {
  const exactReadArtifactIds = new Set(
    pack.requiredReads.flatMap((entry): string[] => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const record = entry as Record<string, unknown>;
      return record.operation === "read" && typeof record.artifactId === "string" && record.artifactId.trim()
        ? [record.artifactId.trim()]
        : [];
    }),
  );
  const explicitlyBlockedArtifactIds = new Set(
    (pack.coverage.requiredArtifactBlockers ?? []).map((entry) => entry.artifactId),
  );
  const satisfied = (artifactId: string): boolean =>
    exactReadArtifactIds.has(artifactId) || explicitlyBlockedArtifactIds.has(artifactId);
  return [...new Set(requiredArtifactIds)].filter((artifactId) => {
    const aliases = satisfiedByAliasIds[artifactId] ?? [];
    // A bounded entry (head window) is discharged only by reading its complete body or by
    // an explicit blocker; re-reading the partial window entry itself never discharges it.
    if (aliases.length) {
      return !explicitlyBlockedArtifactIds.has(artifactId) && !aliases.some(satisfied);
    }
    return !satisfied(artifactId);
  });
}

/**
 * Some stage schemas must reproduce an upstream machine object byte-for-byte.
 * A bounded selector is then mechanically insufficient even though it is an
 * otherwise valid exact read.  This check does not choose scientific evidence;
 * it enforces a caller-declared transport requirement.
 */
export function findRequiredWholeScientificStateArtifactReadGaps(
  pack: ApiAuthoredScientificStatePack,
  requiredWholeArtifactIds: string[],
): string[] {
  const wholeReadArtifactIds = new Set(
    pack.requiredReads.flatMap((entry): string[] => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const record = entry as Record<string, unknown>;
      const locator = record.locator && typeof record.locator === "object" && !Array.isArray(record.locator)
        ? record.locator as Record<string, unknown>
        : undefined;
      return record.operation === "read" &&
          typeof record.artifactId === "string" &&
          record.artifactId.trim() &&
          locator?.type === "all"
        ? [record.artifactId.trim()]
        : [];
    }),
  );
  return [...new Set(requiredWholeArtifactIds)].filter(
    (artifactId) => !wholeReadArtifactIds.has(artifactId),
  );
}

function parseScientificStateReadLocator(value: unknown): WorkflowArtifactReadLocator | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (record.type === "all") return { type: "all" };
  if (
    (record.type === "line_range" || record.type === "char_range") &&
    typeof record.start === "number" &&
    Number.isFinite(record.start) &&
    typeof record.end === "number" &&
    Number.isFinite(record.end)
  ) {
    return { type: record.type, start: record.start, end: record.end };
  }
  if (
    (record.type === "latex_label" || record.type === "json_pointer") &&
    typeof record.value === "string"
  ) {
    return { type: record.type, value: record.value };
  }
  return undefined;
}

function readLocatorSatisfiesContract(
  actual: WorkflowArtifactReadLocator,
  required: WorkflowArtifactReadLocator,
): boolean {
  if (actual.type === "all") return true;
  if (actual.type !== required.type) return false;
  if (actual.type === "line_range" || actual.type === "char_range") {
    return required.type === actual.type &&
      actual.start === required.start &&
      actual.end === required.end;
  }
  if (actual.type === "latex_label" || actual.type === "json_pointer") {
    return required.type === actual.type && actual.value === required.value;
  }
  return false;
}

function requiredReadContractKey(contract: RequiredScientificStateArtifactReadContract): string {
  return `${contract.artifactId.trim()}\u0000${JSON.stringify(contract.locator)}`;
}

/**
 * Enforce caller-declared exact final-read selectors. These are mechanical
 * transport obligations, not API scientific relevance decisions. A whole
 * artifact read is a lossless superset of every selector on the same artifact;
 * otherwise the final state pack must reproduce the exact declared locator.
 * requiredArtifactBlockers deliberately cannot waive these hard contracts.
 */
export function findRequiredScientificStateArtifactReadContractGaps(
  pack: ApiAuthoredScientificStatePack,
  requiredContracts: RequiredScientificStateArtifactReadContract[],
): RequiredScientificStateArtifactReadContract[] {
  const exactReads = pack.requiredReads.flatMap((entry): Array<{
    artifactId: string;
    locator: WorkflowArtifactReadLocator;
  }> => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    const artifactId = typeof record.artifactId === "string" ? record.artifactId.trim() : "";
    const locator = parseScientificStateReadLocator(record.locator);
    return record.operation === "read" && artifactId && locator
      ? [{ artifactId, locator }]
      : [];
  });
  const uniqueContracts = new Map<string, RequiredScientificStateArtifactReadContract>();
  for (const contract of requiredContracts) {
    const artifactId = contract.artifactId.trim();
    if (!artifactId) continue;
    const normalized = { artifactId, locator: contract.locator };
    uniqueContracts.set(requiredReadContractKey(normalized), normalized);
  }
  return [...uniqueContracts.values()].filter((contract) =>
    !exactReads.some((read) =>
      read.artifactId === contract.artifactId &&
      readLocatorSatisfiesContract(read.locator, contract.locator)
    )
  );
}

export function isScientificStatePackCompatibleWithArtifacts(
  pack: StoredScientificStatePack,
  currentArtifactIds: string[],
  currentStageContractSha256?: string,
): boolean {
  if (
    currentStageContractSha256 &&
    pack.stageContractSha256 !== currentStageContractSha256
  ) {
    return false;
  }
  const current = new Set(currentArtifactIds);
  const previous = new Set(pack.basedOnArtifactIds);
  if (!current.size || current.size !== previous.size) {
    return false;
  }
  return [...current].every((artifactId) => previous.has(artifactId));
}

export async function loadLatestScientificStatePack(
  workspacePath: string,
  sessionId: string,
  targetStage?: string,
): Promise<StoredScientificStatePack | undefined> {
  const root = resolveStatePackRoot(workspacePath, sessionId);
  try {
    const pointer = JSON.parse(await fs.readFile(path.join(root, "latest.json"), "utf8")) as {
      file?: string;
    };
    if (!pointer.file) return undefined;
    const latestPath = path.resolve(root, pointer.file);
    if (!isPathInside(root, latestPath) || path.extname(latestPath).toLowerCase() !== ".json") {
      return undefined;
    }
    const latest = JSON.parse(
      await fs.readFile(latestPath, "utf8"),
    ) as StoredScientificStatePack;
    const latestExpectedStage = targetStage ?? latest.targetStage;
    if (
      !collectStoredScientificStatePackIntegrityIssues(latest, {
        sessionId,
        targetStage: latestExpectedStage,
      }).length &&
      (!targetStage || latest.targetStage === targetStage)
    ) {
      return latest;
    }
    if (!targetStage) return undefined;

    // State packs are stage-local API working memory. If the workflow returns to an earlier
    // stage, recover that stage's newest pack instead of leaking downstream claims and reads.
    const entries = await fs.readdir(root, { withFileTypes: true });
    const matching: StoredScientificStatePack[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json") || entry.name === "latest.json") continue;
      try {
        const candidate = JSON.parse(
          await fs.readFile(path.join(root, entry.name), "utf8"),
        ) as StoredScientificStatePack;
        if (!collectStoredScientificStatePackIntegrityIssues(candidate, {
          sessionId,
          targetStage,
        }).length) {
          matching.push(candidate);
        }
      } catch {
        // A malformed historical pack is not a substitute for API-authored state.
      }
    }
    return matching.sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function saveApiAuthoredScientificStatePack(options: {
  workspacePath: string;
  sessionId: string;
  targetStage: string;
  stageContractSha256?: string;
  basedOnArtifactIds: string[];
  state: ApiAuthoredScientificStatePack;
}): Promise<{ pack: StoredScientificStatePack; filePath: string }> {
  const root = resolveStatePackRoot(options.workspacePath, options.sessionId);
  await fs.mkdir(root, { recursive: true });
  return withStatePackLock(root, async () => {
    const previous = await loadLatestScientificStatePack(options.workspacePath, options.sessionId);
    const apiStateText = JSON.stringify(options.state);
    const sha256 = sha256Text(apiStateText);
    const packId = `${Date.now()}-${sanitizeFilePart(options.targetStage)}-${sha256.slice(0, 12)}`;
    const pack: StoredScientificStatePack = {
      schemaVersion: "autophysicist-stored-scientific-state-v1",
      packId,
      sessionId: options.sessionId,
      targetStage: options.targetStage,
      createdAt: new Date().toISOString(),
      previousPackId: previous?.packId,
      stageContractSha256: options.stageContractSha256,
      basedOnArtifactIds: [...new Set(options.basedOnArtifactIds)],
      sha256,
      apiAuthoredState: options.state,
    };
    const fileName = `${packId}.json`;
    const filePath = path.join(root, fileName);
    await fs.writeFile(filePath, `${JSON.stringify(pack, null, 2)}\n`, "utf8");
    const temporaryPointer = path.join(root, `latest.${randomUUID()}.tmp`);
    await fs.writeFile(
      temporaryPointer,
      `${JSON.stringify({ schemaVersion: "autophysicist-state-pointer-v1", packId, file: fileName }, null, 2)}\n`,
      "utf8",
    );
    const pointerPath = path.join(root, "latest.json");
    try {
      await fs.rename(temporaryPointer, pointerPath);
    } catch {
      await fs.rm(pointerPath, { force: true });
      await fs.rename(temporaryPointer, pointerPath);
    }
    return { pack, filePath };
  });
}
