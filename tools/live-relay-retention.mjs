import fs from "node:fs";
import path from "node:path";

const RETENTION_TTL_MIN_MS = 60 * 60_000;
const RETENTION_TTL_MAX_MS = 10 * 365 * 24 * 60 * 60_000;
const RETENTION_MAX_REQUESTS_LIMIT = 10_000_000;

export const LIVE_RELAY_RETENTION_ENV = Object.freeze({
  ttlMs: "AP_LIVE_RELAY_RETENTION_TTL_MS",
  maxRequests: "AP_LIVE_RELAY_RETENTION_MAX_REQUESTS",
  dryRun: "AP_LIVE_RELAY_RETENTION_DRY_RUN",
});

function parseOptionalInteger(value, { name, min, max }) {
  if (value === undefined || value === null) {
    return undefined;
  }
  const text = typeof value === "string" ? value.trim() : undefined;
  const parsed = typeof value === "number"
    ? value
    : text && /^\d+$/.test(text)
      ? Number(text)
      : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be a base-10 integer in the range ${min}..${max}; received ${JSON.stringify(value)}`);
  }
  return parsed;
}

function parseOptionalBoolean(value, name) {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (value === true || value === false) {
    return value;
  }
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }
  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }
  throw new Error(`${name} must be true/false or 1/0; received ${JSON.stringify(value)}`);
}

export function resolveLiveRelayRetentionConfig(environment = {}, overrides = {}) {
  const ttlMs = parseOptionalInteger(
    overrides.ttlMs ?? environment[LIVE_RELAY_RETENTION_ENV.ttlMs],
    {
      name: LIVE_RELAY_RETENTION_ENV.ttlMs,
      min: RETENTION_TTL_MIN_MS,
      max: RETENTION_TTL_MAX_MS,
    },
  );
  const maxRequests = parseOptionalInteger(
    overrides.maxRequests ?? environment[LIVE_RELAY_RETENTION_ENV.maxRequests],
    {
      name: LIVE_RELAY_RETENTION_ENV.maxRequests,
      min: 1,
      max: RETENTION_MAX_REQUESTS_LIMIT,
    },
  );
  const dryRun = parseOptionalBoolean(
    overrides.dryRun ?? environment[LIVE_RELAY_RETENTION_ENV.dryRun],
    LIVE_RELAY_RETENTION_ENV.dryRun,
  ) ?? false;

  return Object.freeze({
    enabled: ttlMs !== undefined || maxRequests !== undefined,
    ttlMs,
    maxRequests,
    dryRun,
  });
}

function parseArchiveName(name) {
  const request = /^req-(\d+)(?:-(?:timeout|aborted|author_failed))?\.json$/i.exec(name);
  if (request) {
    return request[1];
  }
  const response = /^resp-(\d+)(?:\.txt|\.failure\.json)$/i.exec(name);
  return response?.[1];
}

function inspectArchiveGroups(archiveDirectory) {
  const resolvedDirectory = path.resolve(archiveDirectory);
  const directoryStat = fs.lstatSync(resolvedDirectory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
    throw new Error(`Refusing to prune a non-directory or symlinked archive path: ${resolvedDirectory}`);
  }

  const groups = new Map();
  let ignoredFiles = 0;
  for (const entry of fs.readdirSync(resolvedDirectory, { withFileTypes: true })) {
    const requestId = parseArchiveName(entry.name);
    if (!requestId || !entry.isFile() || entry.isSymbolicLink()) {
      ignoredFiles += 1;
      continue;
    }
    const filePath = path.resolve(resolvedDirectory, entry.name);
    if (path.dirname(filePath) !== resolvedDirectory) {
      ignoredFiles += 1;
      continue;
    }
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      ignoredFiles += 1;
      continue;
    }
    const group = groups.get(requestId) ?? {
      requestId,
      newestMtimeMs: 0,
      files: [],
    };
    group.newestMtimeMs = Math.max(group.newestMtimeMs, stat.mtimeMs);
    group.files.push({ filePath, bytes: stat.size });
    groups.set(requestId, group);
  }

  return { resolvedDirectory, groups: [...groups.values()], ignoredFiles };
}

export function planLiveRelayArchiveCleanup(
  archiveDirectory,
  retentionConfig,
  nowMs = Date.now(),
) {
  if (!retentionConfig?.enabled) {
    return Object.freeze({
      enabled: false,
      dryRun: Boolean(retentionConfig?.dryRun),
      requestGroupsFound: 0,
      requestGroupsSelected: 0,
      filesSelected: 0,
      bytesSelected: 0,
      ignoredFiles: 0,
      selectedFiles: [],
    });
  }
  if (!Number.isFinite(nowMs)) {
    throw new Error(`Cleanup reference time must be finite; received ${JSON.stringify(nowMs)}`);
  }

  const { groups, ignoredFiles } = inspectArchiveGroups(archiveDirectory);
  const selectedRequestIds = new Set();
  if (retentionConfig.ttlMs !== undefined) {
    const cutoffMs = nowMs - retentionConfig.ttlMs;
    for (const group of groups) {
      // Delete a request/response group only when every known file in that group
      // is old. This avoids leaving half of a recent audit pair behind.
      if (group.newestMtimeMs < cutoffMs) {
        selectedRequestIds.add(group.requestId);
      }
    }
  }

  if (retentionConfig.maxRequests !== undefined && groups.length > retentionConfig.maxRequests) {
    const newestFirst = [...groups].sort((left, right) =>
      right.newestMtimeMs - left.newestMtimeMs || right.requestId.localeCompare(left.requestId));
    for (const group of newestFirst.slice(retentionConfig.maxRequests)) {
      selectedRequestIds.add(group.requestId);
    }
  }

  const selectedGroups = groups.filter((group) => selectedRequestIds.has(group.requestId));
  const selectedFiles = selectedGroups.flatMap((group) => group.files);
  return Object.freeze({
    enabled: true,
    dryRun: retentionConfig.dryRun,
    requestGroupsFound: groups.length,
    requestGroupsSelected: selectedGroups.length,
    filesSelected: selectedFiles.length,
    bytesSelected: selectedFiles.reduce((total, file) => total + file.bytes, 0),
    ignoredFiles,
    selectedFiles,
  });
}

export function pruneLiveRelayArchive(archiveDirectory, retentionConfig, nowMs = Date.now()) {
  const plan = planLiveRelayArchiveCleanup(archiveDirectory, retentionConfig, nowMs);
  if (!plan.enabled || plan.dryRun) {
    return Object.freeze({ ...plan, filesDeleted: 0, bytesDeleted: 0, errors: [] });
  }

  let filesDeleted = 0;
  let bytesDeleted = 0;
  const errors = [];
  const resolvedArchiveDirectory = path.resolve(archiveDirectory);
  for (const candidate of plan.selectedFiles) {
    try {
      // Re-check immediately before unlinking. Cleanup is never recursive and
      // never follows a symlink created after the plan was calculated.
      const directoryStat = fs.lstatSync(resolvedArchiveDirectory);
      if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
        throw new Error(`Archive directory changed during cleanup: ${resolvedArchiveDirectory}`);
      }
      if (path.dirname(candidate.filePath) !== resolvedArchiveDirectory) {
        throw new Error(`Refusing to unlink an archive file outside done/: ${candidate.filePath}`);
      }
      const stat = fs.lstatSync(candidate.filePath);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        continue;
      }
      fs.unlinkSync(candidate.filePath);
      filesDeleted += 1;
      bytesDeleted += candidate.bytes;
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return Object.freeze({ ...plan, filesDeleted, bytesDeleted, errors });
}
