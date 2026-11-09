// Optional, child-only shallow TEMP and actual child-process timings for the test layer.
// No store, test set, persistence guarantee or test assertion is changed.
import { constants, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Legacy, unselected helper gate; all preparation and cleanup count. */
export const TEST_LAYER_BUDGET_MS = 120_000;
/** Owner decision 2026-10-23: the complete quick engineering layer has 350 seconds. */
export const QUICK_TEST_LAYER_BUDGET_MS = 350_000;
/** Owner decision 2026-10-23: the complete blind engineering layer also has 350 seconds. */
export const BLIND_TEST_LAYER_BUDGET_MS = 350_000;

/** Preserve an existing failure; elapsed time is evidence, never an adjustable allowance. */
function applyBudgetExitCode(previousExitCode, elapsedMs, budgetMs) {
  if (previousExitCode !== undefined && previousExitCode !== 0) return previousExitCode;
  return !Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > budgetMs ? 1 : 0;
}
export function layerBudgetExitCode(previousExitCode, elapsedMs) {
  return applyBudgetExitCode(previousExitCode, elapsedMs, TEST_LAYER_BUDGET_MS);
}

// Fixed policy by layer, not an environment/CLI allowance. Legacy callers keep
// their old 120 s behavior; only explicitly selected layers use the owner decisions.
const LAYER_BUDGETS = Object.freeze({
  quick: Object.freeze({ TEST_LAYER_BUDGET_MS: QUICK_TEST_LAYER_BUDGET_MS,
    layerBudgetExitCode: (previousExitCode, elapsedMs) => applyBudgetExitCode(previousExitCode, elapsedMs, QUICK_TEST_LAYER_BUDGET_MS) }),
  blind: Object.freeze({ TEST_LAYER_BUDGET_MS: BLIND_TEST_LAYER_BUDGET_MS,
    layerBudgetExitCode: (previousExitCode, elapsedMs) => applyBudgetExitCode(previousExitCode, elapsedMs, BLIND_TEST_LAYER_BUDGET_MS) }),
});
export function testLayerBudget(layerName) {
  if (!Object.hasOwn(LAYER_BUDGETS, layerName)) throw new TypeError("Unknown test-layer budget policy.");
  return LAYER_BUDGETS[layerName];
}

export function temporaryParentOption(argumentsGiven, environment = process.env) {
  const values = [];
  for (let index = 0; index < argumentsGiven.length; index++) {
    const argument = argumentsGiven[index];
    if (argument === "--temp-parent") values.push(argumentsGiven[++index]);
    else if (argument.startsWith("--temp-parent=")) values.push(argument.slice("--temp-parent=".length));
  }
  if (values.length > 1) throw new Error("--temp-parent must be given at most once");
  const value = values.length ? values[0] : environment.AP_LW_TEST_TEMP_PARENT;
  if (value === undefined && values.length === 0) return null;
  if (typeof value !== "string" || !value || !path.isAbsolute(value)) throw new Error("the temporary parent must be an absolute existing plain directory");
  return path.resolve(value);
}

/** Every existing ancestor is checked, without following a junction to inspect its descendants. */
export async function assertPlainDirectory(directory) {
  const resolved = path.resolve(directory);
  const root = path.parse(resolved).root;
  let component = root;
  for (const piece of ["", ...path.relative(root, resolved).split(path.sep).filter(Boolean)]) {
    if (piece) component = path.join(component, piece);
    const info = await fs.lstat(component, { bigint: true });
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("the temporary path or its ancestor is not a plain directory");
  }
  const real = await fs.realpath(resolved);
  const equal = process.platform === "win32" ? real.toLowerCase() === resolved.toLowerCase() : real === resolved;
  if (!equal) throw new Error("the temporary path resolves outside its declared directory");
  return fs.lstat(resolved, { bigint: true });
}

/** Read-only, bounded repository-volume/OS selection. Never search drives, create a parent,
 * follow a redirected ancestor or fall back to a repository/global cache. */
export async function defaultLayerTemporaryParent({ repositoryRoot, environment = process.env,
  platform = process.platform, homeDirectory = os.homedir(), temporaryDirectory = os.tmpdir(),
  inspect = assertPlainDirectory, writable = directory => fs.access(directory, constants.W_OK) } = {}) {
  if (typeof repositoryRoot !== "string" || !path.isAbsolute(repositoryRoot))
    throw new Error("the default test temporary parent requires the actual repository boundary");
  const child = (parent, ...parts) => typeof parent === "string" && path.isAbsolute(parent) ? path.join(parent, ...parts) : null;
  const repository = path.resolve(repositoryRoot);
  // Derive shallow candidates only from the actual repository, never a guessed
  // drive or scanned volume. Existing ordinary writable parents alone qualify.
  const osCandidates = platform === "win32"
    ? [child(environment.LOCALAPPDATA, "Temp"), child(homeDirectory, "AppData", "Local", "Temp"), child(environment.SYSTEMROOT, "Temp"), temporaryDirectory]
    : ["/tmp", "/private/tmp", "/var/tmp", temporaryDirectory];
  const candidates = [path.parse(repository).root, path.dirname(repository), ...osCandidates];
  const seen = new Set();
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !path.isAbsolute(candidate)) continue;
    const selected = path.resolve(candidate), key = platform === "win32" ? selected.toLowerCase() : selected;
    if (seen.has(key)) continue;
    seen.add(key);
    if (platform === "win32" && !/^[a-z]:[\\/]$/i.test(path.parse(selected).root)) continue;
    const relative = path.relative(repository, selected);
    if (!/^[\x20-\x7e]+$/.test(selected)
      || !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))) continue;
    try { await inspect(selected); await writable(selected); return selected; }
    catch { /* Only the next derived/fixed source is eligible; no directory is created here. */ }
  }
  throw new Error("No existing writable plain external ASCII temporary parent is available from repository/OS roots; configure --temp-parent explicitly.");
}

export async function createLayerTemporaryDirectory(parent) {
  if (parent === null) return null;
  await assertPlainDirectory(parent);
  const directory = await fs.mkdtemp(path.join(parent, "ap-lightweight-layer-"));
  // Recheck ancestors and identity after creation: a redirected parent is never cleaned through.
  const info = await assertPlainDirectory(directory);
  // Installed tsx uses exactly this directory name below os.tmpdir(); keep it private in
  // the ownership object, rather than printing the host's account name in timing receipts.
  const compilerCacheName = `tsx-${process.geteuid ? process.geteuid() : os.userInfo().username}`;
  return { directory, parent: path.resolve(parent), dev: info.dev, ino: info.ino, compilerCacheName };
}

export function childTemporaryEnvironment(owned, environment = process.env) {
  if (!owned) return { ...environment };
  return { ...environment, TEMP: owned.directory, TMP: owned.directory, TMPDIR: owned.directory };
}

export const CODE_TRANSFORM_CACHE_POLICY = "cold-private-v1";

/** Explicit runner-only opt-in, validated before any temporary directory is made.
 * This is a code-transform cache, not Node's V8 cache or a scientific cache. */
export function codeTransformCachePolicy(environment = process.env, { temporaryParent = null, layerName = null, repositoryRoot = null } = {}) {
  const value = environment.AP_LW_TEST_CODE_TRANSFORM_CACHE;
  if (value === undefined) return null;
  if (value !== CODE_TRANSFORM_CACHE_POLICY) throw new Error("AP_LW_TEST_CODE_TRANSFORM_CACHE must be cold-private-v1 when present");
  if (typeof temporaryParent !== "string" || !path.isAbsolute(temporaryParent))
    throw new Error("cold-private-v1 requires an owned layer temporary directory parent");
  if (layerName === "blind") {
    if (!/^[\x20-\x7e]+$/.test(temporaryParent))
      throw new Error("cold-private-v1 blind temporary parent must use printable ASCII");
    if (typeof repositoryRoot !== "string" || !path.isAbsolute(repositoryRoot))
      throw new Error("cold-private-v1 blind temporary parent requires the actual repository boundary");
    const relative = path.relative(path.resolve(repositoryRoot), path.resolve(temporaryParent));
    if (relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
      throw new Error("cold-private-v1 blind temporary parent must lie outside the actual repository");
  }
  return value;
}

/** The caller supplies only createLayerTemporaryDirectory's already plain,
 * identity-bound mkdtemp result. No account/global cache is read or redirected. */
export function childCodeTransformCacheEnvironment(owned, environment = process.env, policy = null) {
  if (policy === null) return childTemporaryEnvironment(owned, environment);
  if (policy !== CODE_TRANSFORM_CACHE_POLICY) throw new Error("unknown code-transform cache policy");
  const identity = value => typeof value === "bigint" ? value >= 0n : Number.isSafeInteger(value) && value >= 0;
  if (!owned || typeof owned.directory !== "string" || !path.isAbsolute(owned.directory)
    || typeof owned.parent !== "string" || path.dirname(owned.directory) !== owned.parent
    || !path.basename(owned.directory).startsWith("ap-lightweight-layer-")
    || !identity(owned.dev) || !identity(owned.ino) || typeof owned.compilerCacheName !== "string" || !owned.compilerCacheName)
    throw new Error("cold-private-v1 requires the known owned layer temporary directory");
  const child = { ...environment };
  // Windows is case-insensitive, including when the intermediate JS object is not.
  const reserved = new Set(["TSX_DISABLE_CACHE", "TEMP", "TMP", "TMPDIR"]);
  for (const key of Object.keys(child)) if (reserved.has(key.toUpperCase())) delete child[key];
  return childTemporaryEnvironment(owned, child);
}

/**
 * Only remove our still-identical mkdtemp directory and its narrowly recognized tsx cache.
 * Test cleanup owns all other contents. Never visit or remove an old/global compiler cache.
 * A leftover may be held by an unconfirmed test descendant: keep it, never recursively remove it
 * and never inspect or terminate unrelated processes. The cleanup wait itself is bounded.
 */
export async function cleanupLayerTemporaryDirectory(owned, { timeoutMs = 2_000, inspect = assertPlainDirectory, removeEmpty = fs.rmdir } = {}) {
  if (!owned) return { enabled: false, confirmed: true, removed: false, reason: "not_enabled" };
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10_000) throw new Error("invalid temporary cleanup deadline");
  let timer;
  let expired = false;
  const action = (async () => {
    try {
      if (path.dirname(owned.directory) !== owned.parent || !path.basename(owned.directory).startsWith("ap-lightweight-layer-"))
        return { enabled: true, confirmed: false, removed: false, reason: "ownership_invalid" };
      const info = await inspect(owned.directory);
      if (info.dev !== owned.dev || info.ino !== owned.ino) return { enabled: true, confirmed: false, removed: false, reason: "identity_changed" };
      if (expired) return { enabled: true, confirmed: false, removed: false, reason: "cleanup_deadline" };
      const entries = await fs.readdir(owned.directory);
      if (entries.length && (entries.length !== 1 || entries[0] !== owned.compilerCacheName))
        return { enabled: true, confirmed: false, removed: false, reason: "ENOTEMPTY" };
      let compilerCacheFilesRemoved = 0;
      if (entries.length) {
        const cache = path.join(owned.directory, owned.compilerCacheName);
        const cacheInfo = await assertPlainDirectory(cache);
        const names = await fs.readdir(cache);
        // tsx's content-addressed, flat JSON cache is <time bucket>-<sha1>. No other
        // entry, subdirectory, link or large/unbounded tree is eligible for deletion.
        if (names.length > 5_000 || names.some(name => !/^\d+-[a-f0-9]{40}$/.test(name)))
          return { enabled: true, confirmed: false, removed: false, reason: "compiler_cache_unrecognized" };
        const files = [];
        for (const name of names) {
          if (expired) return { enabled: true, confirmed: false, removed: false, reason: "cleanup_deadline" };
          const target = path.join(cache, name);
          const leaf = await fs.lstat(target, { bigint: true });
          if (!leaf.isFile() || leaf.isSymbolicLink() || leaf.size > 8_388_608n)
            return { enabled: true, confirmed: false, removed: false, reason: "compiler_cache_unrecognized" };
          files.push({ target, dev: leaf.dev, ino: leaf.ino });
        }
        // Preflight the whole flat cache before removing anything; then recheck the
        // ancestor and leaf identities for every exact unlink target, without recursion.
        for (const file of files) {
          const rootNow = await assertPlainDirectory(owned.directory);
          const cacheNow = await assertPlainDirectory(cache);
          const leaf = await fs.lstat(file.target, { bigint: true });
          if (rootNow.dev !== owned.dev || rootNow.ino !== owned.ino || cacheNow.dev !== cacheInfo.dev || cacheNow.ino !== cacheInfo.ino
            || !leaf.isFile() || leaf.isSymbolicLink() || leaf.dev !== file.dev || leaf.ino !== file.ino)
            return { enabled: true, confirmed: false, removed: false, reason: "compiler_cache_identity_changed" };
          if (expired) return { enabled: true, confirmed: false, removed: false, reason: "cleanup_deadline" };
          await fs.unlink(file.target);
          compilerCacheFilesRemoved++;
        }
        const cacheNow = await assertPlainDirectory(cache);
        if (cacheNow.dev !== cacheInfo.dev || cacheNow.ino !== cacheInfo.ino)
          return { enabled: true, confirmed: false, removed: false, reason: "compiler_cache_identity_changed" };
        if (expired) return { enabled: true, confirmed: false, removed: false, reason: "cleanup_deadline" };
        await removeEmpty(cache);
      }
      const rootNow = await inspect(owned.directory);
      if (rootNow.dev !== owned.dev || rootNow.ino !== owned.ino)
        return { enabled: true, confirmed: false, removed: false, reason: "identity_changed" };
      if (expired) return { enabled: true, confirmed: false, removed: false, reason: "cleanup_deadline" };
      await removeEmpty(owned.directory);
      return { enabled: true, confirmed: true, removed: true, reason: "empty_owned_directory_removed", compilerCacheFilesRemoved };
    } catch (error) {
      if (error?.code === "ENOENT") {
        // A vanished cache leaf is not proof that the owned directory itself is gone.
        try { await fs.lstat(owned.directory); }
        catch (rootError) { if (rootError?.code === "ENOENT") return { enabled: true, confirmed: true, removed: false, reason: "already_absent" }; }
        return { enabled: true, confirmed: false, removed: false, reason: "cleanup_path_disappeared" };
      }
      return { enabled: true, confirmed: false, removed: false, reason: ["ENOTEMPTY", "EEXIST", "EBUSY", "EPERM", "EACCES"].includes(error?.code) ? error.code : "plain_directory_check_or_cleanup_failed" };
    }
  })();
  try {
    return await Promise.race([action, new Promise(resolve => { timer = setTimeout(() => { expired = true; resolve({ enabled: true, confirmed: false, removed: false, reason: "cleanup_deadline" }); }, timeoutMs); })]);
  } finally { clearTimeout(timer); }
}

export const FILE_TIMING_PREFIX = "[ap-lightweight-file-timing] ";
export const FILE_TIMING_EVENT_SCHEMA = "lightweight-test-file-timing-event-v2";

/** Strict current events and implicit-v1 events; legacy CPU stays unknown, never fabricated. */
export function fileTimingCollector(relativeFiles, token, startedAt) {
  const timings = new Map(relativeFiles.map(file => [file, { file, startMs: null, endMs: null, durationMs: null, exitCode: null,
    eventSchema: null, selfCpuMicroseconds: null }]));
  const versions = new Map();
  const invalid = new Set();
  return {
    accept(message) {
      if (typeof message !== "string" || !message.startsWith(FILE_TIMING_PREFIX)) return false;
      let record;
      try { record = JSON.parse(message.slice(FILE_TIMING_PREFIX.length).trim()); } catch { return false; }
      if (record?.token !== token || !timings.has(record.file)) return false;
      const version = record.schema === FILE_TIMING_EVENT_SCHEMA ? 2 : Object.hasOwn(record, "schema") ? null : 1;
      const keys = Object.keys(record).sort().join(",");
      const expected = version === 2
        ? (record.event === "start" ? "at,event,file,schema,token" : "at,event,exitCode,file,schema,selfCpuMicroseconds,token")
        : (record.event === "start" ? "at,event,file,token" : "at,event,exitCode,file,token");
      const cpu = record.selfCpuMicroseconds;
      const validCpu = version !== 2 || record.event !== "end" || (cpu && typeof cpu === "object" && !Array.isArray(cpu)
        && Object.keys(cpu).sort().join(",") === "system,user"
        && [cpu.user, cpu.system].every(value => Number.isSafeInteger(value) && value >= 0));
      if (version === null || keys !== expected || !validCpu
        || !["start", "end"].includes(record.event) || !Number.isFinite(record.at) || record.at < startedAt
        || (record.event === "end" && !Number.isSafeInteger(record.exitCode))
        || (versions.has(record.file) && versions.get(record.file) !== version)) { invalid.add(record.file); return true; }
      const row = timings.get(record.file);
      const field = record.event === "start" ? "startMs" : "endMs";
      if (row[field] !== null) { invalid.add(record.file); return true; }
      versions.set(record.file, version);
      row.eventSchema = version === 2 ? FILE_TIMING_EVENT_SCHEMA : "lightweight-test-file-timing-event-v1";
      row[field] = record.at - startedAt;
      if (record.event === "end") {
        row.exitCode = record.exitCode;
        if (version === 2) row.selfCpuMicroseconds = { user: cpu.user, system: cpu.system };
      }
      if (row.startMs !== null && row.endMs !== null) {
        row.durationMs = row.endMs - row.startMs;
        if (row.durationMs < 0) invalid.add(record.file);
      }
      return true;
    },
    summary() {
      const files = [...timings.values()];
      return { schema: "lightweight-test-file-timings-v2", clock: "child-performance-timeOrigin-plus-now", includesChildStartup: true,
        cpuAccounting: { unit: "microseconds", scope: "selected-test-file-process-self", includesChildStartup: true, includesDescendants: false },
        complete: invalid.size === 0 && files.every(row => row.startMs !== null && row.endMs !== null), invalidFiles: [...invalid], files };
    },
  };
}
