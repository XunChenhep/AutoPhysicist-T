import { createHash } from 'node:crypto';
import { lstat, open, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_ARCHIVE_BYTES = 161 * 1024 * 1024;
const SCHEMA = 'autophysicist-v4-presentation-source-package-v1';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  CRC_TABLE[index] = value >>> 0;
}
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ CRC_TABLE[(value ^ byte) & 0xff];
  return (value ^ 0xffffffff) >>> 0;
}
export const HELP = `Download the source package for one explicitly selected saved presentation.

Usage:
  node tools/export-v4-manuscript-source.mjs --session=v4-ID --attempt=attempt-UUID --output=PATH.zip

Optional: --stage=manuscript_draft --base-url=http://127.0.0.1:5174

This performs one read-only GET. It does not select a latest attempt, generate a
presentation, compile, or call a scientific provider. The output directory must
already exist. An existing output file is never overwritten.
`;

export function parseSourceExportArguments(args) {
  const options = {};
  for (const arg of args) {
    const match = /^--(session|attempt|output|stage|base-url)=(.+)$/.exec(arg);
    if (!match || Object.hasOwn(options, match[1])) throw new Error('Use each named --option=value once; --session, --attempt and --output are required.');
    options[match[1]] = match[2];
  }
  const sessionId = options.session, attemptId = options.attempt, stageId = options.stage ?? 'manuscript_draft';
  if (!/^v4-[A-Za-z0-9][A-Za-z0-9_-]{0,155}$/.test(sessionId ?? '') || !/^attempt-[a-f0-9-]{36}$/.test(attemptId ?? '')
    || !/^[a-z][a-z0-9_]{0,79}$/.test(stageId)) throw new Error('An explicit valid session, stage and attempt identity is required.');
  if (!options.output || !/\.zip$/i.test(options.output)) throw new Error('Choose an explicit output filename ending in .zip.');
  const base = new URL(options['base-url'] ?? 'http://127.0.0.1:5174');
  if (!['http:', 'https:'].includes(base.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)
    || base.username || base.password || base.search || base.hash || !['/', '/api/v4', '/api/v4/'].includes(base.pathname))
    throw new Error('The base URL must identify the local app on loopback, with no credentials, query or unrelated path.');
  base.pathname = `/api/v4/sessions/${sessionId}/presentations/${stageId}/${attemptId}/source-package`;
  return { sessionId, stageId, attemptId, url: base.href, output: path.resolve(options.output) };
}

/** Inspect bounded ZIP32 STORE entries in memory; no extraction or filesystem names from the archive. */
export function validateSourceArchive(bytes, identity, expectedSha256) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 22 || bytes.length > MAX_ARCHIVE_BYTES || !/^[a-f0-9]{64}$/.test(expectedSha256 ?? '')
    || sha256(bytes) !== expectedSha256) throw new Error('Source package size or response SHA-256 binding is invalid.');
  const end = bytes.length - 22;
  if (bytes.readUInt32LE(end) !== 0x06054b50 || bytes.readUInt16LE(end + 20) !== 0
    || bytes.readUInt32LE(end + 4) !== 0) throw new Error('Source package is not the expected single-volume ZIP32.');
  const count = bytes.readUInt16LE(end + 10), start = bytes.readUInt32LE(end + 16);
  if (!count || count > 140 || count !== bytes.readUInt16LE(end + 8) || start + bytes.readUInt32LE(end + 12) !== end)
    throw new Error('Source package ZIP directory bounds are invalid.');
  const files = new Map(); let central = start, expectedLocal = 0;
  for (let index = 0; index < count; index++) {
    if (central + 46 > end || bytes.readUInt32LE(central) !== 0x02014b50) throw new Error('Source package ZIP directory is incomplete.');
    const length = bytes.readUInt32LE(central + 24), nameLength = bytes.readUInt16LE(central + 28), local = bytes.readUInt32LE(central + 42);
    if (central + 46 + nameLength > end || local !== expectedLocal || local + 30 > start || bytes.readUInt32LE(local) !== 0x04034b50
      || bytes.readUInt16LE(central + 8) !== 0x800 || bytes.readUInt16LE(local + 6) !== 0x800
      || bytes.readUInt16LE(central + 10) !== 0 || bytes.readUInt16LE(local + 8) !== 0
      || bytes.readUInt32LE(central + 20) !== length || bytes.readUInt32LE(local + 18) !== length || bytes.readUInt32LE(local + 22) !== length
      || bytes.readUInt16LE(local + 26) !== nameLength || bytes.readUInt16LE(local + 28) !== 0
      || bytes.readUInt16LE(central + 30) !== 0 || bytes.readUInt16LE(central + 32) !== 0 || bytes.readUInt16LE(central + 34) !== 0)
      throw new Error('Source package ZIP entry is unsupported or inconsistent.');
    const name = bytes.subarray(central + 46, central + 46 + nameLength).toString('utf8'), dataStart = local + 30 + nameLength;
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$/.test(name) || files.has(name) || dataStart + length > start
      || bytes.subarray(local + 30, dataStart).toString('utf8') !== name) throw new Error('Source package entry name or data bounds are unsafe.');
    const data = bytes.subarray(dataStart, dataStart + length), checksum = crc32(data);
    if (checksum !== bytes.readUInt32LE(central + 16) || checksum !== bytes.readUInt32LE(local + 14)) throw new Error('Source package ZIP checksum is invalid.');
    files.set(name, data); expectedLocal = dataStart + length; central += 46 + nameLength;
  }
  if (central !== end || expectedLocal !== start) throw new Error('Source package contains unbound ZIP data.');
  let manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files.get('source-package-manifest.json'))); }
  catch { throw new Error('Source package manifest is missing or unreadable.'); }
  if (manifest.schemaVersion !== SCHEMA || manifest.sessionId !== identity.sessionId || manifest.stageId !== identity.stageId
    || manifest.attemptId !== identity.attemptId || manifest.compilationPerformed !== false || manifest.exactSavedSourceBytes !== true
    || !Array.isArray(manifest.files) || manifest.files.length !== files.size - 1
    || !['accepted.json', 'report.tex', 'report.txt', 'presentation-receipt.json', 'README.txt'].every(name => files.has(name)))
    throw new Error('Source package manifest does not bind the requested saved presentation.');
  const bound = new Set();
  for (const file of manifest.files) {
    const data = files.get(file?.name);
    if (!data || file.name === 'source-package-manifest.json' || bound.has(file.name) || data.length !== file.byteLength || sha256(data) !== file.sha256)
      throw new Error('Source package entry fails its manifest hash or byte-length binding.');
    bound.add(file.name);
  }
  return manifest;
}

export async function exportSourcePackage(options, { fetchImpl = fetch } = {}) {
  try { await lstat(options.output); throw new Error('The output already exists; choose a new ZIP filename.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!(await stat(path.dirname(options.output))).isDirectory()) throw new Error('The output parent must be an existing directory.');
  const response = await fetchImpl(options.url, { method: 'GET', redirect: 'error', headers: { Accept: 'application/zip' }, signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`Source package download failed: HTTP ${response.status}. No output file was created.`);
  if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/zip') throw new Error('The response is not a ZIP source package.');
  const announced = response.headers.get('content-length');
  if (announced !== null && (!/^\d+$/.test(announced) || Number(announced) > MAX_ARCHIVE_BYTES)) throw new Error('The announced source package size is invalid.');
  if (!response.body) throw new Error('The source package response has no body.');
  const chunks = []; let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength; if (length > MAX_ARCHIVE_BYTES) throw new Error('The source package exceeded its bounded download size.');
    chunks.push(Buffer.from(chunk));
  }
  if (announced !== null && Number(announced) !== length) throw new Error('The source package download was incomplete.');
  const bytes = Buffer.concat(chunks), digest = response.headers.get('x-source-package-sha256');
  const manifest = validateSourceArchive(bytes, options, digest);
  const handle = await open(options.output, 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
  return { output: options.output, byteLength: bytes.length, sha256: digest, sessionId: manifest.sessionId, stageId: manifest.stageId,
    attemptId: manifest.attemptId, rendererVersion: manifest.rendererVersion, compilationPerformed: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    if (process.argv.slice(2).length === 1 && process.argv[2] === '--help') console.log(HELP);
    else console.log(JSON.stringify(await exportSourcePackage(parseSourceExportArguments(process.argv.slice(2))), null, 2));
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
