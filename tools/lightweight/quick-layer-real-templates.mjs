// Per-run, explicitly opted-in reuse of real engine-built engineering fixtures.
// No cross-run cache, links, constructed state, provider call, or assertion bypass.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { assertPlainDirectory } from "./quick-layer-runtime.mjs";

export const REAL_TEMPLATE_PROFILES = Object.freeze({ "at-manuscript-review": 22, "after-manuscript-review": 23,
  "after-final-report": 25, "service-base": 25 });
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const plainObject = value => value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, names) => plainObject(value) && Object.keys(value).sort().join(",") === [...names].sort().join(",");
const hashPattern = /^[a-f0-9]{64}$/;
const tokenPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const segment = value => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(value) && value !== "." && value !== "..";
const relativePath = value => typeof value === "string" && value.split("/").every(segment);

export const REAL_TEMPLATE_PHASE_PREFIX = "real template phase: ";
const phaseSchema = "lightweight-real-template-phase-v1";
const phaseEnvironmentKeys = ["AP_LW_PHASE_TIMING_TOKEN", "AP_LW_PHASE_TIMING_ROOT"];
export function realTemplatePhaseTimingOption(argumentsGiven) {
  const matches = argumentsGiven.filter(argument => argument === "--phase-timing" || argument.startsWith("--phase-timing="));
  if (!matches.length) return false;
  if (matches.length !== 1 || matches[0] !== "--phase-timing") throw new Error("--phase-timing must be a single flag without a value");
  return true;
}

/** An outer run's opt-in must not leak into a new runner invocation. */
export function realTemplatePhaseTimingEnvironment(environment, enabled, token, root) {
  const result = { ...environment };
  for (const key of phaseEnvironmentKeys) delete result[key];
  if (enabled) {
    if (!tokenPattern.test(token) || typeof root !== "string" || !path.isAbsolute(root)) throw new Error("invalid phase timing invocation binding");
    result.AP_LW_PHASE_TIMING_TOKEN = token;
    result.AP_LW_PHASE_TIMING_ROOT = root;
  }
  return result;
}

/** Wall-only diagnostic: neither the operation nor its original error is rewritten. */
export function createRealTemplatePhaseTimer({ token, root, file = process.argv[1] }, write = line => process.stdout.write(line)) {
  if (!tokenPattern.test(token) || typeof root !== "string" || !path.isAbsolute(root)) throw new Error("invalid phase timing invocation binding");
  const label = file ? path.relative(root, path.resolve(file)).split(path.sep).join("/") : "process";
  return async (phase, operation, { profile = null, counts = () => null, aggregate = false } = {}) => {
    const start = performance.now();
    let status = "failed", result;
    try { result = await operation(); status = "complete"; return result; }
    finally {
      const end = performance.now();
      // Logging is passive even if a diagnostic sink/count callback itself fails.
      // Do not inspect error.message or serialize original errors/fixture contents.
      let statistics = null;
      try { if (status === "complete") statistics = counts(result); } catch { /* unknown statistics */ }
      const count = key => Number.isSafeInteger(statistics?.[key]) && statistics[key] >= 0 ? statistics[key] : null;
      try {
        write(`${REAL_TEMPLATE_PHASE_PREFIX}${JSON.stringify({ schema: phaseSchema, token, file: label, pid: process.pid,
          phase, profile, aggregate, startEpochMs: performance.timeOrigin + start, endEpochMs: performance.timeOrigin + end,
          durationMs: end - start, status, files: count("files"), bytes: count("bytes") })}\n`);
      } catch { /* telemetry never replaces an operation's result or error */ }
    }
  };
}

function phaseTimer() {
  const token = process.env.AP_LW_PHASE_TIMING_TOKEN, root = process.env.AP_LW_PHASE_TIMING_ROOT;
  return tokenPattern.test(token ?? "") && typeof root === "string" && path.isAbsolute(root)
    ? createRealTemplatePhaseTimer({ token, root }) : null;
}
function timed(phase, operation, details) {
  const timer = phaseTimer();
  return timer ? timer(phase, operation, details) : operation();
}
const inventoryCounts = entries => ({ files: entries.filter(entry => entry.kind === "file").length,
  bytes: entries.reduce((total, entry) => total + (entry.kind === "file" ? entry.bytes : 0), 0) });

/** Only exact current-token rows are lifted out of the spec reporter; other stdout remains untouched. */
export function realTemplatePhaseTimingRow(line, token) {
  if (!line.startsWith(REAL_TEMPLATE_PHASE_PREFIX) || line.length > 16_384 || !tokenPattern.test(token ?? "")) return null;
  try {
    const row = JSON.parse(line.slice(REAL_TEMPLATE_PHASE_PREFIX.length));
    if (!exactKeys(row, ["schema", "token", "file", "pid", "phase", "profile", "aggregate", "startEpochMs", "endEpochMs", "durationMs", "status", "files", "bytes"])
      || row.schema !== phaseSchema || row.token !== token || typeof row.file !== "string" || typeof row.phase !== "string"
      || !Number.isSafeInteger(row.pid) || row.pid < 1 || !(row.profile === null || typeof row.profile === "string")
      || typeof row.aggregate !== "boolean" || !["complete", "failed"].includes(row.status)
      || ![row.startEpochMs, row.endEpochMs, row.durationMs].every(Number.isFinite)
      || row.endEpochMs < row.startEpochMs || row.durationMs < 0
      || ![row.files, row.bytes].every(value => value === null || Number.isSafeInteger(value) && value >= 0)) return null;
    return row;
  } catch { return null; }
}

export function realTemplatesOption(argumentsGiven, layer, temporaryParent, environment = {}) {
  const matches = argumentsGiven.filter(argument => argument === "--shared-real-templates" || argument.startsWith("--shared-real-templates="));
  // Explicit child-process opt-in lets an unchanged nested npm check use the same
  // measured quick configuration. No persistent host setting or default changes.
  const configured = layer === "quick" ? environment.AP_LW_TEST_SHARED_REAL_TEMPLATES : undefined;
  if (configured !== undefined && configured !== "1") throw new Error("AP_LW_TEST_SHARED_REAL_TEMPLATES must be exactly 1 when explicitly configured");
  if (!matches.length && configured === undefined) return false;
  if (matches.length > 1 || matches.length === 1 && matches[0] !== "--shared-real-templates" || layer !== "quick" || temporaryParent === null)
    throw new Error("--shared-real-templates is a single quick-layer opt-in requiring --temp-parent (or AP_LW_TEST_TEMP_PARENT)");
  return true;
}

/** Inventory only plain paths. Links (including directory junctions) are rejected before descending. */
export async function realTemplateInventory(directory, { phase = "inventory", profile = null } = {}) {
  return scanRealTemplateInventory(directory, { phase, profile });
}

/** Cleanup binds identity to this same complete scan, never a second unverified snapshot. */
async function scanRealTemplateInventory(directory, { phase = "inventory", profile = null } = {}, identities = null) {
  return timed(phase, async () => {
    await assertPlainDirectory(directory);
    const entries = [];
    let bytes = 0;
    const visit = async (parent, prefix) => {
      for (const name of (await fs.readdir(parent)).sort()) {
        if (!segment(name)) throw new Error("unrecognized template path");
        const relative = prefix ? `${prefix}/${name}` : name;
        const absolute = path.join(parent, name);
        const info = identities ? await fs.lstat(absolute, { bigint: true }) : await fs.lstat(absolute);
        if (info.isSymbolicLink()) throw new Error("template links are forbidden");
        if (identities) identities.set(relative, info);
        if (info.isDirectory()) { entries.push({ path: relative, kind: "directory" }); await visit(absolute, relative); }
        else if (info.isFile()) {
          if (info.nlink !== (identities ? 1n : 1)) throw new Error("template hard links are forbidden");
          if (info.size > 16_777_216) throw new Error("template byte bound exceeded");
          const size = Number(info.size);
          bytes += size;
          if (bytes > 67_108_864) throw new Error("template byte bound exceeded");
          entries.push({ path: relative, kind: "file", bytes: size, sha256: digest(await fs.readFile(absolute)) });
        } else throw new Error("template entry is not a plain file or directory");
        if (entries.length > 10_000) throw new Error("template entry bound exceeded");
      }
    };
    await visit(directory, "");
    return entries;
  }, { profile, counts: inventoryCounts });
}

export const realTemplateTreeSha256 = entries => digest(JSON.stringify(entries));

/** All fixture/engine/prompt/generated inputs are hashed afresh once per consuming file, not across runs. */
export async function realTemplateSourceSha256(repository) {
  const inputs = [];
  return timed("source_whole_fingerprint", async () => {
    // Includes reused v4 renderer/bibliography utilities and shared capacity/runtime modules,
    // not just the lightweight directory: these are actual builder/service dependencies too.
    for (const relative of ["server/src", "server/tests/lightweight/helpers", "shared"]) {
      const entries = await realTemplateInventory(path.join(repository, ...relative.split("/")), { phase: "source_whole_inventory" });
      inputs.push(...entries.filter(entry => entry.kind === "file").map(entry => ({ path: `${relative}/${entry.path}`, sha256: entry.sha256 })));
    }
    for (const relative of ["package.json", "server/package.json", "tools/lightweight/quick-layer-real-templates.mjs", "tools/lightweight/build-real-template-pool.ts"]) {
      const absolute = path.join(repository, ...relative.split("/"));
      await assertPlainDirectory(path.dirname(absolute));
      const info = await fs.lstat(absolute);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error("source input is not plain");
      inputs.push({ path: relative, sha256: digest(await fs.readFile(absolute)) });
    }
    for (const relative of ["package-lock.json", "server/package-lock.json", "pnpm-lock.yaml"]) {
      const absolute = path.join(repository, ...relative.split("/"));
      let info;
      try { info = await fs.lstat(absolute); } catch (error) { if (error?.code === "ENOENT") continue; throw error; }
      await assertPlainDirectory(path.dirname(absolute));
      if (!info.isFile() || info.isSymbolicLink()) throw new Error("dependency lock input is not plain");
      inputs.push({ path: relative, sha256: digest(await fs.readFile(absolute)) });
    }
    return digest(JSON.stringify({ node: process.versions.node, inputs }));
  }, { aggregate: true, counts: () => ({ files: inputs.length, bytes: null }) });
}

export async function createRealTemplatePool(ownedTemporary, token) {
  if (!ownedTemporary || !tokenPattern.test(token)) throw new Error("template pool requires owned TEMP and a fresh token");
  const root = await assertPlainDirectory(ownedTemporary.directory);
  if (root.dev !== ownedTemporary.dev || root.ino !== ownedTemporary.ino) throw new Error("TEMP identity changed before pool creation");
  const directory = path.join(ownedTemporary.directory, "real-templates");
  await fs.mkdir(directory);
  const info = await assertPlainDirectory(directory);
  return { directory, parent: ownedTemporary.directory, dev: info.dev, ino: info.ino, token };
}

export async function publishRealTemplateProfile(pool, name, root, proof) {
  return timed("profile_publish", async () => {
    if (!Object.hasOwn(REAL_TEMPLATE_PROFILES, name)) throw new Error("unknown real template profile");
    const directory = path.join(pool, name);
    await assertPlainDirectory(pool);
    await fs.mkdir(directory);
    const rootName = path.basename(root);
    if (!segment(rootName)) throw new Error("invalid profile root name");
    const tree = await realTemplateInventory(root, { phase: "source_profile_inventory", profile: name });
    if (tree.some(entry => entry.path.split("/").some(piece => piece.includes("engine-lock")))) throw new Error("a locked fixture cannot be published");
    const destination = path.join(directory, rootName);
    await timed("ordinary_copy", () => fs.cp(root, destination, { recursive: true, force: false, errorOnExist: true }), { profile: name, counts: () => inventoryCounts(tree) });
    if (realTemplateTreeSha256(await realTemplateInventory(destination, { phase: "destination_inventory", profile: name })) !== realTemplateTreeSha256(tree)) throw new Error("profile copy differs from its actual builder output");
    return { name, rootName, taskId: proof.taskId, proof, tree, treeSha256: realTemplateTreeSha256(tree) };
  }, { profile: name, aggregate: true, counts: profile => inventoryCounts(profile.tree) });
}

function validateManifest(manifest, token) {
  if (!exactKeys(manifest, ["schema", "token", "sourceSha256", "profiles"]) || manifest.schema !== "lightweight-real-template-pool-v1"
    || !tokenPattern.test(token) || manifest.token !== token || !hashPattern.test(manifest.sourceSha256)
    || !Array.isArray(manifest.profiles) || manifest.profiles.length !== 4) throw new Error("invalid real template manifest");
  const seen = new Set();
  for (const profile of manifest.profiles) {
    if (!exactKeys(profile, ["name", "rootName", "taskId", "proof", "tree", "treeSha256"]) || !Object.hasOwn(REAL_TEMPLATE_PROFILES, profile.name)
      || seen.has(profile.name) || !segment(profile.rootName) || !segment(profile.taskId) || !Array.isArray(profile.tree)
      || profile.tree.length > 10_000 || !hashPattern.test(profile.treeSha256) || realTemplateTreeSha256(profile.tree) !== profile.treeSha256)
      throw new Error("invalid real template profile");
    seen.add(profile.name);
    const paths = new Set();
    for (const entry of profile.tree) {
      if (!relativePath(entry.path) || paths.has(entry.path) || !(entry.kind === "directory" ? exactKeys(entry, ["path", "kind"])
        : entry.kind === "file" && exactKeys(entry, ["path", "kind", "bytes", "sha256"]) && Number.isSafeInteger(entry.bytes) && entry.bytes >= 0 && hashPattern.test(entry.sha256)))
        throw new Error("invalid real template tree entry");
      paths.add(entry.path);
    }
    const proof = profile.proof;
    if (!exactKeys(proof, ["engineBuilt", "provider", "compiler", "taskId", "stageCount", "stateSha256", "calls", "localVersions"])
      || proof.engineBuilt !== true || proof.provider !== "ScriptedProvider/manuscriptAnswer (offline synthetic engineering fixture)"
      || proof.taskId !== profile.taskId || proof.stageCount !== REAL_TEMPLATE_PROFILES[profile.name] || !hashPattern.test(proof.stateSha256)
      || proof.compiler !== (profile.name === "service-base" ? "RecordingCompiler (synthetic PDF fixture, not TeX)" : null)
      || proof.localVersions !== (profile.name === "service-base" ? 1 : 0) || !Array.isArray(proof.calls) || proof.calls.length !== proof.stageCount)
      throw new Error("invalid actual-build proof");
    if (profile.rootName !== (profile.name === "service-base" ? "app-data" : profile.taskId)) throw new Error("profile root and task identity differ");
    const prefix = profile.name === "service-base" ? `lightweight/tasks/${profile.taskId}/` : "";
    const hashes = new Map(profile.tree.filter(entry => entry.kind === "file").map(entry => [entry.path, entry.sha256]));
    if (hashes.get(`${prefix}run/state.json`) !== proof.stateSha256) throw new Error("state proof is not bound to profile bytes");
    const stageIds = new Set();
    const callIds = new Set();
    for (const [index, call] of proof.calls.entries()) {
      if (!exactKeys(call, ["stageId", "stageNumber", "callId", "deliverySha256", "metaSha256", "requestSha256", "inputsSha256", "answerSha256"])
        || !segment(call.stageId) || call.stageNumber !== index + 1 || !/^call-[a-f0-9-]{36}$/.test(call.callId)
        || ["deliverySha256", "metaSha256", "requestSha256", "inputsSha256", "answerSha256"].some(key => !hashPattern.test(call[key])))
        throw new Error("invalid stage call proof");
      if (stageIds.has(call.stageId) || callIds.has(call.callId)) throw new Error("duplicate actual stage/call proof");
      stageIds.add(call.stageId);
      callIds.add(call.callId);
      const bindings = { deliverySha256: `stages/${String(call.stageNumber).padStart(2, "0")}-${call.stageId}/delivery.json`,
        metaSha256: `calls/${call.callId}/meta.json`, requestSha256: `calls/${call.callId}/request.md`,
        inputsSha256: `calls/${call.callId}/inputs.json`, answerSha256: `calls/${call.callId}/answer.txt` };
      if (Object.entries(bindings).some(([key, relative]) => hashes.get(`${prefix}${relative}`) !== call[key])) throw new Error("stage proof is not bound to actual profile bytes");
    }
  }
}

const sourceFingerprints = new Map();
export async function readRealTemplateManifest(pool, token, manifestSha256, repository) {
  let byteLength = null;
  const manifest = await timed("manifest_read", async () => {
    if (!path.isAbsolute(pool) || !hashPattern.test(manifestSha256)) throw new Error("invalid shared template binding");
    await assertPlainDirectory(pool);
    const manifestPath = path.join(pool, "manifest.json");
    const info = await fs.lstat(manifestPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 8_388_608) throw new Error("manifest is not a bounded plain file");
    const bytes = await fs.readFile(manifestPath);
    byteLength = bytes.length;
    if (digest(bytes) !== manifestSha256) throw new Error("shared template manifest bytes changed");
    const manifest = JSON.parse(bytes.toString("utf8"));
    validateManifest(manifest, token);
    return manifest;
  }, { counts: () => ({ files: 1, bytes: byteLength }) });
  let pending = sourceFingerprints.get(repository);
  if (!pending) {
    pending = realTemplateSourceSha256(repository);
    sourceFingerprints.set(repository, pending);
  }
  await timed("source_fingerprint_binding", async () => {
    if (await pending !== manifest.sourceSha256) throw new Error("shared template source fingerprint differs");
  }, { aggregate: true });
  return manifest;
}

/** Never return the shared path: each test file keeps its original, independently writable private template. */
export async function copyRealTemplate(pool, name, parent, token, manifestSha256, repository) {
  return timed("profile_acquisition", async () => {
    const manifest = await readRealTemplateManifest(pool, token, manifestSha256, repository);
    const profile = manifest.profiles.find(candidate => candidate.name === name);
    if (!profile) throw new Error("requested real template is absent");
    await assertPlainDirectory(parent);
    const source = path.join(pool, name, profile.rootName);
    const tree = await realTemplateInventory(source, { phase: "source_profile_inventory", profile: name });
    if (realTemplateTreeSha256(tree) !== profile.treeSha256) throw new Error("shared template bytes changed");
    const root = path.join(parent, profile.rootName);
    await timed("ordinary_copy", () => fs.cp(source, root, { recursive: true, force: false, errorOnExist: true }), { profile: name, counts: () => inventoryCounts(tree) });
    if (realTemplateTreeSha256(await realTemplateInventory(root, { phase: "destination_inventory", profile: name })) !== profile.treeSha256) throw new Error("private template bytes differ");
    return { root, taskId: profile.taskId };
  }, { profile: name, aggregate: true });
}

/** Known-inventory individual unlink/rmdir only; an unknown, changed or redirected pool is kept. */
export async function cleanupRealTemplatePool(owned, expected, { timeoutMs = 10_000 } = {}) {
  if (!owned) return { enabled: false, confirmed: true, reason: "not_enabled" };
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10_000) throw new Error("invalid real template cleanup deadline");
  let expired = false;
  let timer;
  const cleanup = (async () => {
    try {
      if (path.dirname(owned.directory) !== owned.parent || path.basename(owned.directory) !== "real-templates") throw new Error("invalid pool ownership");
      const identity = await assertPlainDirectory(owned.directory);
      if (identity.dev !== owned.dev || identity.ino !== owned.ino) throw new Error("pool identity changed");
      const identities = new Map();
      const actual = await scanRealTemplateInventory(owned.directory, {}, identities);
      if (expected === null ? actual.length !== 0 : realTemplateTreeSha256(actual) !== realTemplateTreeSha256(expected)) throw new Error("pool inventory changed or incomplete");
      if (expired) throw new Error("pool cleanup deadline");
      for (const entry of [...actual].reverse()) {
        const target = path.join(owned.directory, ...entry.path.split("/"));
        const rootNow = await assertPlainDirectory(owned.directory);
        if (rootNow.dev !== owned.dev || rootNow.ino !== owned.ino) throw new Error("pool identity changed");
        await assertPlainDirectory(path.dirname(target));
        const info = await fs.lstat(target, { bigint: true });
        const before = identities.get(entry.path);
        if (info.dev !== before.dev || info.ino !== before.ino || info.isSymbolicLink() || (entry.kind === "directory" ? !info.isDirectory() : !info.isFile())) throw new Error("pool entry identity changed");
        if (expired) throw new Error("pool cleanup deadline");
        if (entry.kind === "directory") await fs.rmdir(target);
        else await fs.unlink(target);
      }
      const rootNow = await assertPlainDirectory(owned.directory);
      if (rootNow.dev !== owned.dev || rootNow.ino !== owned.ino || expired) throw new Error("pool identity changed or cleanup deadline");
      await fs.rmdir(owned.directory);
      return { enabled: true, confirmed: true, reason: "known_owned_pool_removed" };
    } catch { return { enabled: true, confirmed: false, reason: expired ? "pool_cleanup_deadline" : "pool_inventory_or_identity_unconfirmed" }; }
  })();
  try {
    return await Promise.race([cleanup, new Promise(resolve => { timer = setTimeout(() => { expired = true; resolve({ enabled: true, confirmed: false, reason: "pool_cleanup_deadline" }); }, timeoutMs); })]);
  } finally { clearTimeout(timer); }
}

export async function sealRealTemplatePool(pool, token, sourceSha256, profiles) {
  return timed("manifest_publish", async () => {
    const manifest = { schema: "lightweight-real-template-pool-v1", token, sourceSha256, profiles };
    validateManifest(manifest, token);
    const bytes = `${JSON.stringify(manifest)}\n`;
    await fs.writeFile(path.join(pool, "manifest.json"), bytes, { flag: "wx" });
    return digest(bytes);
  });
}
