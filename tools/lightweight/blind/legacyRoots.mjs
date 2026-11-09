// Explicit historical COPY registration for a NEW isolated instance. No original is read,
// no copy is made here, and no historical byte or scientific field is written or repaired.
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BlindError, ensure, REPOSITORY, samePath, sha256, within } from "./common.mjs";

export const LEGACY_ROOTS_MANIFEST_SCHEMA = "lightweight-legacy-roots-manifest-v1";
export const LEGACY_ROOTS_ENV = "AP_LW_LEGACY_ROOTS";
export const LEGACY_INDEX_ENV = "AP_LW_LEGACY_INDEX_SHA256";
const SHA = /^[a-f0-9]{64}$/;
const object = value => !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
const native = value => process.platform === "win32" ? path.toNamespacedPath(value) : value;
const normal = value => path.resolve(value.replace(/^\\\\\?\\/, ""));
const overlap = (a, b) => within(a, b) || within(b, a);
const failure = (code, message, cause) => new BlindError(code, message, cause ? { cause: cause.code ?? cause.message ?? String(cause) } : undefined);

function absolute(value, label) {
  ensure(typeof value === "string" && path.isAbsolute(value) && !/[\r\n\0]/.test(value)
    && !/^(?:\\\\|\/\/)/.test(value), "LEGACY_ROOTS_UNSAFE_PATH", `${label} must be an absolute local plain path, not a namespace or network path.`);
  const tail = value.slice(path.parse(value).root.length);
  ensure(!tail.split(/[\\/]/).some(part => part === "." || part === ".." || part.includes(":")), "LEGACY_ROOTS_UNSAFE_PATH", `${label} must not contain traversal or alternate-stream components.`);
  return path.resolve(value);
}

/** All existing ancestors are checked without following directory links or junctions. */
async function plain(file, directory) {
  const resolved = absolute(file, "Registered path"), anchor = path.parse(resolved).root;
  const parts = path.relative(anchor, resolved).split(path.sep).filter(Boolean);
  let candidate = anchor;
  for (const [index, component] of parts.entries()) {
    candidate = path.join(candidate, component);
    let stat;
    try { stat = await fs.lstat(native(candidate)); }
    catch (error) { throw failure("LEGACY_ROOTS_IO", `Registered storage cannot be read: ${candidate}.`, error); }
    const last = index === parts.length - 1;
    ensure(!stat.isSymbolicLink() && (last && !directory ? stat.isFile() && stat.nlink === 1 : stat.isDirectory()), "LEGACY_ROOTS_UNSAFE_PATH", `Registered storage is not a plain unlinked ${last && !directory ? "file" : "directory"}: ${candidate}.`);
  }
  let real;
  try { real = normal(await fs.realpath(native(resolved))); }
  catch (error) { throw failure("LEGACY_ROOTS_IO", `Registered storage cannot be resolved: ${resolved}.`, error); }
  ensure(samePath(real, resolved), "LEGACY_ROOTS_UNSAFE_PATH", `Registered storage crosses a redirected path: ${resolved}.`);
  return resolved;
}
async function bytes(file) {
  await plain(file, false);
  try { return await fs.readFile(native(file)); }
  catch (error) { throw failure("LEGACY_ROOTS_IO", `Registered file cannot be read: ${file}.`, error); }
}
const fileSha = file => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(native(file)).on("data", chunk => hash.update(chunk)).on("end", () => resolve(hash.digest("hex")))
    .on("error", error => reject(failure("LEGACY_ROOTS_IO", `Registered copy file cannot be read: ${file}.`, error)));
});

function snapshotEntries(raw) {
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(raw); }
  catch (error) { throw failure("LEGACY_ROOTS_SNAPSHOT_INVALID", "A copy snapshot must be UTF-8 path/size/SHA TSV.", error); }
  ensure(text === "" || text.endsWith("\n") && !text.includes("\r"), "LEGACY_ROOTS_SNAPSHOT_INVALID", "Copy snapshot lines use LF and end in LF.");
  const entries = text === "" ? [] : text.slice(0, -1).split("\n").map(line => {
    const fields = line.split("\t"), [relative, size, hash] = fields;
    ensure(fields.length === 3 && relative && !/[\\\0]/.test(relative) && !path.posix.isAbsolute(relative)
      && relative.split("/").every(part => part && part !== "." && part !== ".." && !/[<>:"|?*]/.test(part) && !/[. ]$/.test(part))
      && /^(?:0|[1-9]\d*)$/.test(size) && Number.isSafeInteger(Number(size)) && SHA.test(hash), "LEGACY_ROOTS_SNAPSHOT_INVALID", "A copy snapshot has an unsafe path, size or SHA field.");
    return { relative, size: Number(size), sha256: hash };
  });
  ensure(entries.every((entry, index) => !index || entries[index - 1].relative < entry.relative), "LEGACY_ROOTS_SNAPSHOT_INVALID", "Copy snapshot paths must be unique and in JavaScript string order.");
  return entries;
}

async function copyEntries(root) {
  const result = [];
  async function walk(directory, prefix) {
    let names;
    try { names = await fs.readdir(native(directory)); }
    catch (error) { throw failure("LEGACY_ROOTS_IO", `Registered copy directory cannot be listed: ${directory}.`, error); }
    for (const name of names.sort()) {
      const relative = prefix ? `${prefix}/${name}` : name, full = path.join(directory, name);
      let stat;
      try { stat = await fs.lstat(native(full)); }
      catch (error) { throw failure("LEGACY_ROOTS_IO", `Registered copy entry cannot be read: ${full}.`, error); }
      ensure(!stat.isSymbolicLink(), "LEGACY_ROOTS_UNSAFE_PATH", `Registered copy contains a link or junction: ${relative}.`);
      let resolved;
      try { resolved = normal(await fs.realpath(native(full))); }
      catch (error) { throw failure("LEGACY_ROOTS_IO", `Registered copy entry cannot be resolved: ${full}.`, error); }
      ensure(samePath(resolved, full), "LEGACY_ROOTS_UNSAFE_PATH", `Registered copy contains a redirected entry: ${relative}.`);
      if (stat.isDirectory()) await walk(full, relative);
      else {
        ensure(stat.isFile() && stat.nlink === 1, "LEGACY_ROOTS_UNSAFE_PATH", `Registered copy contains a non-regular or hard-linked entry: ${relative}.`);
        result.push({ relative, size: stat.size, sha256: await fileSha(full) });
      }
    }
  }
  await walk(root, "");
  return result.sort((a, b) => a.relative < b.relative ? -1 : a.relative > b.relative ? 1 : 0);
}

/** Reads only the explicit manifest, snapshot files and copies; refusals precede export. */
export async function loadLegacyRootsManifest(file, { repository = REPOSITORY, target, blindRun, packetsRoot } = {}) {
  const protectedRoots = [...new Set([REPOSITORY, path.resolve(repository)])].flatMap(repo => [path.join(repo, "app-data", "v4"), path.join(repo, "output", "readability-validation-20260921", "app-data", "v4")]);
  const manifestFile = absolute(file, "--legacy-roots-manifest");
  ensure(protectedRoots.every(root => !within(root, manifestFile)), "LEGACY_ROOTS_OVERLAP", "The manifest cannot be read from a protected original.");
  const raw = await bytes(manifestFile);
  let value;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)); }
  catch (error) { throw failure("LEGACY_ROOTS_MANIFEST_INVALID", "The explicit legacy roots manifest is not a UTF-8 JSON object.", error); }
  ensure(exact(value, ["schemaVersion", "roots"]) && value.schemaVersion === LEGACY_ROOTS_MANIFEST_SCHEMA && Array.isArray(value.roots) && value.roots.length > 0,
    "LEGACY_ROOTS_MANIFEST_INVALID", "Expected an explicit legacy-roots manifest with at least one owned copy.");
  const roots = value.roots.map(root => {
    ensure(exact(root, ["key", "path", "originalRoot", "snapshot"]) && typeof root.key === "string" && /^[A-Za-z0-9_-]+$/.test(root.key) && root.key !== "main"
      && exact(root.snapshot, ["file", "sha256"]) && SHA.test(root.snapshot.sha256), "LEGACY_ROOTS_MANIFEST_INVALID", "Each copy needs a non-reserved key, path, originalRoot and SHA-bound snapshot file.");
    return { key: root.key, path: absolute(root.path, "Copy path"), originalRoot: absolute(root.originalRoot, "Original root declaration"),
      snapshot: { file: absolute(root.snapshot.file, "Snapshot file"), sha256: root.snapshot.sha256 } };
  });
  ensure(new Set(roots.map(root => root.key)).size === roots.length, "LEGACY_ROOTS_MANIFEST_INVALID", "Historical copy keys must be unique.");
  const originals = roots.map(root => root.originalRoot), newPaths = [target, blindRun, packetsRoot].filter(Boolean).map(item => path.resolve(item));
  for (const [index, root] of roots.entries()) {
    for (const forbidden of [...protectedRoots, ...originals, ...newPaths]) ensure(!overlap(root.path, forbidden), "LEGACY_ROOTS_OVERLAP", `Copy ${root.key} overlaps an original, protected source or new preparation path.`);
    for (const other of roots.slice(index + 1)) ensure(!overlap(root.path, other.path), "LEGACY_ROOTS_OVERLAP", "Historical copies must not overlap one another.");
    for (const reference of [manifestFile, ...roots.map(item => item.snapshot.file)]) ensure(!within(root.path, reference), "LEGACY_ROOTS_OVERLAP", "Manifest and snapshot files must be outside every registered copy.");
  }
  for (const reference of [manifestFile, ...roots.map(root => root.snapshot.file)]) for (const forbidden of [...protectedRoots, ...originals, ...newPaths])
    ensure(!within(forbidden, reference), "LEGACY_ROOTS_OVERLAP", "Manifest and snapshots cannot be read from an original or written preparation path.");
  for (const root of roots) {
    await plain(root.path, true);
    const snapshot = await bytes(root.snapshot.file);
    ensure(sha256(snapshot) === root.snapshot.sha256, "LEGACY_ROOTS_SNAPSHOT_CHANGED", `Copy snapshot SHA changed: ${root.key}.`);
    const expected = snapshotEntries(snapshot), actual = await copyEntries(root.path);
    ensure(JSON.stringify(actual) === JSON.stringify(expected), "LEGACY_ROOTS_COPY_CHANGED", `Copy ${root.key} differs from its complete path/size/SHA snapshot (missing, added or changed file).`);
    root.files = actual.length; root.bytes = actual.reduce((total, entry) => total + entry.size, 0);
    ensure(Number.isSafeInteger(root.bytes), "LEGACY_ROOTS_SNAPSHOT_INVALID", "Copy byte total must be a safe integer.");
  }
  return { manifest: { file: manifestFile, sha256: sha256(raw) }, roots };
}

export const legacyRegisteredRoots = (plan, target) => [{ key: "main", path: path.join(target, "app-data", "v4") },
  ...plan.roots.map(root => ({ key: root.key, path: root.path, snapshotSha256: root.snapshot.sha256 }))];
export const legacyRootPins = roots => roots.map(root => ({ key: root.key, snapshotSha256: root.snapshotSha256 ?? null })).sort((a, b) => a.key.localeCompare(b.key));
export const legacyRegistryEnvironment = plan => JSON.stringify(plan.roots.map(root => ({ key: root.key, path: root.path, snapshotSha256: root.snapshot.sha256 })));
// Independent verifier of the deployed helper's canonical digest; no path is disclosed by the API.
export const legacyPreparedRegistrySha256 = roots => sha256(JSON.stringify(roots.map(root => ({ key: root.key,
  path: process.platform === "win32" ? path.resolve(root.path).toLowerCase() : path.resolve(root.path), snapshotSha256: root.snapshotSha256 ?? null }))
  .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)));
const importFile = file => import(`${pathToFileURL(file).href}?legacy=${Date.now()}-${Math.random()}`);

/** One prepare-side build from the DEPLOYED reader, outside service startup; only the new index is written. */
export async function prepareLegacyRootIndex(plan, target, { modules, repository = REPOSITORY, blindRun, packetsRoot } = {}) {
  target = absolute(target, "New index instance");
  const protectedRoots = [...new Set([REPOSITORY, path.resolve(repository)])].flatMap(repo => [path.join(repo, "app-data", "v4"), path.join(repo, "output", "readability-validation-20260921", "app-data", "v4")]);
  for (const historical of [...protectedRoots, ...plan.roots.flatMap(root => [root.path, root.originalRoot])])
    ensure(!overlap(target, historical), "LEGACY_ROOTS_OVERLAP", "The new index instance cannot overlap any historical copy or original.");
  const started = Date.now(), roots = legacyRegisteredRoots(plan, target), directory = path.join(target, "app-data", "lightweight", "legacy");
  ensure(!await fs.lstat(native(path.join(directory, "index.json"))).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; }),
    "LEGACY_INDEX_EXISTS", "Preparation must not replace an existing historical index.");
  const implementation = modules ?? { ...(await importFile(path.join(target, "server", "dist", "lightweight", "legacy", "taskReader.js"))),
    ...(await importFile(path.join(target, "server", "dist", "lightweight", "legacy", "rootIndex.js"))) };
  const index = await implementation.buildLegacyRootIndex(new implementation.LegacyTaskReader(roots));
  const pins = legacyRootPins(roots), registrySha256 = legacyPreparedRegistrySha256(roots);
  ensure(typeof implementation.legacyRootRegistrySha256 === "function" && implementation.legacyRootRegistrySha256(roots) === registrySha256
    && index.registrySha256 === registrySha256 && JSON.stringify(index.roots) === JSON.stringify(pins), "LEGACY_INDEX_ROOTS", "The deployed index does not bind the exact prepared registry paths and pins.");
  const written = await implementation.writeLegacyRootIndex(directory, index, { historicalRoots: plan.roots.map(root => root.path) });
  const file = path.join(directory, "index.json"), actual = await bytes(file), digest = sha256(actual);
  ensure(samePath(written.path, file) && written.sha256 === digest && digest === sha256(implementation.legacyRootIndexBytes(index)), "LEGACY_INDEX_SHA", "Prepared index differs from the exact bytes returned by the deployed writer.");
  // Re-read all explicit inputs/copy bytes after hydration. This is evidence of agreement, not a hostile-mutation sandbox.
  const checked = await loadLegacyRootsManifest(plan.manifest.file, { repository, target, blindRun, packetsRoot });
  ensure(JSON.stringify(checked) === JSON.stringify(plan), "LEGACY_ROOTS_PREPARE_CHANGED", "Legacy registration changed during preparation.");
  const environment = legacyRegistryEnvironment(plan);
  return { ...plan, environmentSha256: sha256(environment), index: { file, sha256: digest, roots: pins, registrySha256, buildMs: Date.now() - started } };
}

/** Conditional verification; old preparations without this opt-in keep their existing behavior. */
export async function verifyPreparedLegacyRoots(prepared, registered, { repository = REPOSITORY } = {}) {
  try {
    const record = prepared.legacyRoots;
    ensure(object(record) && object(record.manifest) && object(record.index), "LEGACY_ROOTS_RECORD_MISSING", "Explicit prepared legacy bindings have no registration/index record.");
    const plan = await loadLegacyRootsManifest(record.manifest.file, { repository, target: prepared.target, blindRun: prepared.blindRun, packetsRoot: prepared.packetsRoot });
    ensure(JSON.stringify({ manifest: record.manifest, roots: record.roots }) === JSON.stringify(plan), "LEGACY_ROOTS_RECORD_CHANGED", "Prepared root record differs from the immutable input manifest/copies.");
    const environment = legacyRegistryEnvironment(plan), expectedRoots = legacyRegisteredRoots(plan, prepared.target), pins = legacyRootPins(expectedRoots);
    const registrySha256 = legacyPreparedRegistrySha256(expectedRoots);
    ensure(record.environmentSha256 === sha256(environment) && prepared.serviceConfig.environment[LEGACY_ROOTS_ENV] === environment
      && prepared.serviceConfig.environment[LEGACY_INDEX_ENV] === record.index.sha256, "LEGACY_ROOTS_ENV_CHANGED", "Prepared legacy environment is not the manifest/index binding.");
    const configBytes = await bytes(prepared.serviceConfig.file), config = JSON.parse(configBytes.toString("utf8"));
    ensure(sha256(configBytes) === prepared.serviceConfig.sha256 && JSON.stringify(config.environment) === JSON.stringify(prepared.serviceConfig.environment), "LEGACY_ROOTS_SERVICE_CONFIG_CHANGED", "The service config differs from its prepared SHA/environment.");
    ensure(samePath(record.index.file, path.join(prepared.target, "app-data", "lightweight", "legacy", "index.json")), "LEGACY_INDEX_PATH", "The index is not the fixed new-instance path.");
    const raw = await bytes(record.index.file), index = JSON.parse(raw.toString("utf8"));
    ensure(SHA.test(record.index.sha256) && sha256(raw) === record.index.sha256 && JSON.stringify(record.index.roots) === JSON.stringify(pins)
      && JSON.stringify(index.roots) === JSON.stringify(pins) && record.index.registrySha256 === registrySha256 && index.registrySha256 === registrySha256,
      "LEGACY_INDEX_CHANGED", "Frozen index bytes, actual registry paths or pins changed.");
    ensure(!registered?.error, "LEGACY_ROOTS_RUNTIME_UNREACHABLE", `The running registered roots could not be read: ${registered?.error}.`);
    ensure(object(registered) && registered.storageReadOnly === true && registered.registrySha256 === registrySha256 && Array.isArray(registered.roots)
      && registered.roots.every(root => exact(root, ["key", "snapshotSha256"]) && typeof root.key === "string" && (root.snapshotSha256 === null || SHA.test(root.snapshotSha256)))
      && JSON.stringify([...registered.roots].sort((a, b) => a.key.localeCompare(b.key))) === JSON.stringify(pins), "LEGACY_ROOTS_RUNTIME_CHANGED", "Running readonly registry differs from the prepared root/snapshot set.");
    return { passed: true, manifest: record.manifest, index: { file: record.index.file, sha256: record.index.sha256, registrySha256 }, roots: pins };
  } catch (error) { return { passed: false, problem: { code: error.code ?? "LEGACY_ROOTS_VERIFY_FAILED", message: error.message } }; }
}
