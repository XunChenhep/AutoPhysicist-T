import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { assertReleaseCompatibility, validateReleaseContract } from '../shared/release-contract.mjs';

export const SNAPSHOT_MANIFEST = 'frontend-snapshot-manifest.json';
export const SNAPSHOT_SCHEMA = 'autophysicist-frontend-snapshot-v1';
export const SNAPSHOT_LIMITS = Object.freeze({ maxFiles: 4096, maxBytes: 128 * 1024 * 1024, maxManifestBytes: 2 * 1024 * 1024 });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const hasControl = value => [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
const safeName = name => typeof name === 'string' && name.length > 0 && name.length <= 1024 &&
  !/[\\:]/.test(name) && !hasControl(name) && !name.startsWith('/') &&
  name.split('/').every(part => part && part !== '.' && part !== '..');

async function regularFiles(root, prefix = '') {
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Snapshot directories must be real local directories, not links.');
  const result = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (!safeName(name) || entry.isSymbolicLink()) throw new Error(`Unsafe snapshot file: ${name}`);
    if (entry.isDirectory()) result.push(...await regularFiles(path.join(root, entry.name), `${name}/`));
    else if (entry.isFile()) result.push(name);
    else throw new Error(`Unsupported snapshot entry: ${name}`);
    if (result.length > SNAPSHOT_LIMITS.maxFiles) throw new Error('The frontend snapshot contains too many files.');
  }
  return result.sort();
}

async function boundedRead(filename, limit) {
  const stat = await lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('The frontend snapshot has an unsafe or oversized file.');
  const bytes = await readFile(filename);
  if (bytes.length > limit) throw new Error('The frontend snapshot changed or exceeded its byte limit.');
  return bytes;
}

/** Called only after a successful build; never by a running frontend. */
export async function writeFrontendSnapshotManifest(directory, releaseContract, projectRoot = process.cwd()) {
  directory = path.resolve(projectRoot, directory);
  if (!validateReleaseContract(releaseContract)) throw new Error('A valid release identity is required for the frontend snapshot.');
  const names = (await regularFiles(directory)).filter(name => name !== SNAPSHOT_MANIFEST);
  if (!names.includes('index.html') || !names.includes('release-contract.json')) throw new Error('The frontend build is incomplete.');
  const files = [];
  let total = 0;
  for (const name of names) {
    const bytes = await boundedRead(path.join(directory, name), SNAPSHOT_LIMITS.maxBytes - total);
    total += bytes.length;
    files.push({ path: name, bytes: bytes.length, sha256: sha256(bytes) });
    if (name === 'release-contract.json') assertReleaseCompatibility(releaseContract, JSON.parse(bytes.toString('utf8')));
  }
  const manifest = { schemaVersion: SNAPSHOT_SCHEMA, releaseContract, files };
  await writeFile(path.join(directory, SNAPSHOT_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'w' });
  return manifest;
}

/** Reads and validates every byte before it can become a running snapshot. */
export async function readFrontendSnapshot(directory, expectedFingerprint) {
  if (!/^[a-f0-9]{64}$/.test(expectedFingerprint)) throw new Error('A valid expected backend release fingerprint is required.');
  const names = await regularFiles(directory);
  const manifestBytes = await boundedRead(path.join(directory, SNAPSHOT_MANIFEST), SNAPSHOT_LIMITS.maxManifestBytes);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest.schemaVersion !== SNAPSHOT_SCHEMA || !validateReleaseContract(manifest.releaseContract) ||
      manifest.releaseContract.fingerprint !== expectedFingerprint || !Array.isArray(manifest.files) ||
      manifest.files.length > SNAPSHOT_LIMITS.maxFiles) throw new Error('The frontend snapshot does not match the expected backend release.');
  const expectedNames = manifest.files.map(file => file.path);
  if (expectedNames.some(name => !safeName(name) || name === SNAPSHOT_MANIFEST) ||
      new Set(expectedNames).size !== expectedNames.length ||
      JSON.stringify([...expectedNames, SNAPSHOT_MANIFEST].sort()) !== JSON.stringify(names) ||
      !expectedNames.includes('index.html') || !expectedNames.includes('release-contract.json')) throw new Error('The frontend snapshot inventory is invalid or incomplete.');
  const assets = new Map();
  let total = 0;
  for (const file of manifest.files) {
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 0 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('The frontend snapshot inventory has an invalid hash or size.');
    const bytes = await boundedRead(path.join(directory, file.path), SNAPSHOT_LIMITS.maxBytes - total);
    total += bytes.length;
    if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256) throw new Error(`The frontend snapshot file failed verification: ${file.path}`);
    assets.set(file.path, bytes);
  }
  assertReleaseCompatibility(manifest.releaseContract, JSON.parse(assets.get('release-contract.json').toString('utf8')));
  return { manifest, manifestBytes, assets };
}

function cacheDirectory(projectRoot, fingerprint) {
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('Invalid snapshot cache identity.');
  return path.join(projectRoot, '.runtime', 'frontend-snapshots', fingerprint);
}

async function exists(filename) {
  try { await lstat(filename); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function ensureRealCacheParent(projectRoot) {
  let directory = projectRoot;
  for (const part of ['.runtime', 'frontend-snapshots']) {
    directory = path.join(directory, part);
    await mkdir(directory, { recursive: true });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('The snapshot cache must not use symbolic links.');
  }
  return directory;
}

async function checkExistingCacheParents(projectRoot) {
  let directory = projectRoot;
  for (const part of ['.runtime', 'frontend-snapshots']) {
    directory = path.join(directory, part);
    if (!await exists(directory)) return;
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('The snapshot cache must not use symbolic links.');
  }
}

/** Cache-first recovery never rebuilds a new UI against an old running backend.
 * checkOnly is strictly read-only; a normal launch caches already verified bytes.
 */
export async function loadFrontendSnapshot(projectRoot, expectedFingerprint, { checkOnly = false } = {}) {
  await checkExistingCacheParents(projectRoot);
  const cached = cacheDirectory(projectRoot, expectedFingerprint);
  if (await exists(cached)) return readFrontendSnapshot(cached, expectedFingerprint);
  const snapshot = await readFrontendSnapshot(path.join(projectRoot, 'dist'), expectedFingerprint);
  if (checkOnly) return snapshot;
  const parent = await ensureRealCacheParent(projectRoot);
  const staging = path.join(parent, `.preparing-${randomUUID()}`);
  await mkdir(staging);
  for (const [name, bytes] of snapshot.assets) {
    await mkdir(path.dirname(path.join(staging, name)), { recursive: true });
    await writeFile(path.join(staging, name), bytes, { flag: 'wx' });
  }
  await writeFile(path.join(staging, SNAPSHOT_MANIFEST), snapshot.manifestBytes, { flag: 'wx' });
  try { await rename(staging, cached); }
  catch (error) {
    // A concurrent launch can publish the same identity. Never overwrite it.
    // Leave this bounded staging directory for diagnosis instead of broad cleanup.
    if (!await exists(cached)) throw error;
    return readFrontendSnapshot(cached, expectedFingerprint);
  }
  return snapshot;
}
