// Actual private helper / reader bodies with neutral stat and file inputs.
// No protocol replay, task, provider, control, author or scientific data.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import test from 'node:test';
import { readRegular, samePath, sha256 } from '../../lightweight/blind/common.mjs';
import { plainPathWindow } from '../../lightweight/blind/plainPathWindow.mjs';
import { proofReadWindow } from '../../lightweight/blind/proofReadWindow.mjs';
import { markOpaqueScopeFailed } from '../../lightweight/blind/opaqueRefScope.mjs';

const fields = ['dev', 'ino', 'mode', 'nlink', 'size', 'birthtimeNs', 'mtimeNs', 'ctimeNs'];
const directoryFields = ['dev', 'ino', 'mode', 'birthtimeNs'];
const need = (value, why) => { if (!value) throw new Error(why); };
const source = await fs.readFile(new URL('../../lightweight/blind/plainPathWindow.mjs', import.meta.url), 'utf8');
const beginning = source.indexOf('const face ='), exported = source.indexOf('export function plainPathWindow(');
assert.ok(beginning >= 0 && exported > beginning);
const privateHelpers = Function(`${source.slice(beginning, exported)}; return { face, directoryIdentity, sameEndIdentity };`)();
const buildWindow = Function('fs', 'path', 'isDeepStrictEqual', 'proofReadWindow',
  `${source.slice(beginning).replace('export function plainPathWindow(', 'function plainPathWindow(')}; return plainPathWindow;`);
const roles = ['noAuthorTransportContinuation', 'unclaimedTransportContinuation', 'pausedReservedTransportContinuation', 'reservedUnstartedContinuation'];
const readers = new Map();
for (const role of roles) {
  const text = await fs.readFile(new URL(`../../lightweight/blind/${role}.mjs`, import.meta.url), 'utf8');
  const start = text.indexOf('function reader() {'), stop = text.indexOf('\nasync function names(', start);
  assert.ok(start >= 0 && stop > start);
  const body = text.slice(start, stop);
  readers.set(role, { body, create: Function('fs', 'path', 'need', 'samePath', 'readRegular', 'sha256', 'refValid', 'exact', 'digest', 'equal', 'json', 'proofReadWindow', 'plainPathWindow', 'markOpaqueScopeFailed',
    `${body}; return reader;`) });
}
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) && equal(Object.keys(value).sort(), [...keys].sort());
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const refValid = value => exact(value, ['file', 'bytes', 'sha256']) && path.isAbsolute(value.file ?? '') && Number.isSafeInteger(value.bytes) && value.bytes > 0 && digest(value.sha256);
const json = raw => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));

test('actual literal comparison matches the old eight/four-field predicate for real BigInt inputs', async () => {
  const stat = await fs.lstat(new URL(import.meta.url), { bigint: true });
  for (const directory of [false, true]) {
    const observed = { face: privateHelpers.face(stat), directory };
    for (const key of fields) for (const step of [0n, -1n, 1n]) {
      const changed = { ...stat, [key]: stat[key] + step };
      const previous = equal(directory ? privateHelpers.directoryIdentity(privateHelpers.face(changed)) : privateHelpers.face(changed),
        directory ? privateHelpers.directoryIdentity(observed.face) : observed.face);
      assert.equal(privateHelpers.sameEndIdentity(changed, observed), previous, `${directory ? 'directory' : 'file'} ${key} ${step}`);
    }
  }
});

test('actual literal comparison retains exact integer precision without Number or string conversion', () => {
  const baseline = Object.fromEntries(fields.map((key, index) => [key, 2n ** 100n + BigInt(index)]));
  for (const directory of [false, true]) {
    const observed = { face: privateHelpers.face(baseline), directory };
    assert.equal(privateHelpers.sameEndIdentity(baseline, observed), true);
    for (const key of fields) {
      const changed = { ...baseline, [key]: baseline[key] + 1n };
      assert.equal(privateHelpers.sameEndIdentity(changed, observed), directory && !directoryFields.includes(key), key);
    }
  }
});

function neutralWindow({ directory = false, mutate = null, redirect = false, symbolic = false, flippedDirectory = false } = {}) {
  const leaf = path.resolve('literal-neutral-evidence.bin'), events = [], work = {};
  let ending = false, leafStats = 0;
  const stat = isDirectory => ({ dev: 11n, ino: 17n, mode: isDirectory ? 16877n : 33188n, nlink: 1n, size: 7n,
    birthtimeNs: 21n, mtimeNs: 23n, ctimeNs: 29n, isSymbolicLink() { return false; }, isDirectory() { return isDirectory; } });
  const ports = {
    async lstat(file, options) {
      assert.equal(options?.bigint, true);
      events.push({ kind: 'stat', file, ending });
      const now = stat(file === leaf ? directory : true);
      if (ending && file === leaf) {
        leafStats++;
        if (symbolic && leafStats === 1) now.isSymbolicLink = () => true;
        if (flippedDirectory && leafStats === 1) now.isDirectory = () => !directory;
        mutate?.(now, leafStats);
      }
      return now;
    },
    async realpath(file) { events.push({ kind: 'canonical', file, ending }); return ending && file === leaf && redirect ? leaf + '.redirected' : file; },
  };
  const window = buildWindow(ports, path, equal, proofReadWindow)({ need, samePath, work });
  return { window, leaf, events, work, startEnd() { ending = true; }, get leafStats() { return leafStats; } };
}

test('actual end rejects each file field independently at both real stat acquisitions', async () => {
  for (const key of fields) for (const phase of [1, 2]) {
    const f = neutralWindow({ mutate: (stat, at) => { if (at === phase) stat[key] += 1n; } });
    await f.window.check(f.leaf); f.startEnd();
    await assert.rejects(f.window.end(), phase === 1 ? /identity\/canonicality changed at the fresh end/ : /changed during its final canonical check/, `${key} phase ${phase}`);
    assert.equal(f.leafStats, phase);
    assert.equal(f.events.filter(row => row.ending && row.file === f.leaf && row.kind === 'canonical').length, phase - 1);
    await assert.rejects(f.window.check(f.leaf), /closing or closed/);
  }
});

test('actual end retains the directory four-field identity and ignores only the original mutable fields', async () => {
  for (const key of directoryFields) for (const phase of [1, 2]) {
    const f = neutralWindow({ directory: true, mutate: (stat, at) => { if (at === phase) stat[key] += 1n; } });
    await f.window.check(f.leaf); f.startEnd();
    await assert.rejects(f.window.end(), phase === 1 ? /identity\/canonicality changed at the fresh end/ : /changed during its final canonical check/, `${key} phase ${phase}`);
    assert.equal(f.leafStats, phase);
  }
  for (const key of fields.filter(key => !directoryFields.includes(key))) {
    const f = neutralWindow({ directory: true, mutate: stat => { stat[key] += 1n; } });
    await f.window.check(f.leaf); f.startEnd(); await f.window.end();
    assert.equal(f.leafStats, 2, `${key} retains both original real observations`);
  }
});

test('actual end retains symbolic/directory short-circuit and canonicality error order', async () => {
  for (const options of [{ symbolic: true }, { flippedDirectory: true }, { redirect: true }]) {
    const f = neutralWindow(options); await f.window.check(f.leaf); f.startEnd();
    await assert.rejects(f.window.end(), /identity\/canonicality changed at the fresh end/);
    assert.equal(f.leafStats, 1);
    assert.equal(f.events.filter(row => row.ending && row.file === f.leaf && row.kind === 'canonical').length, options.redirect ? 1 : 0);
  }
});

test('actual successful end still executes stat/canonical/stat for every distinct observed path', async () => {
  const f = neutralWindow(); await f.window.check(f.leaf); f.startEnd(); await f.window.end();
  const paths = [...new Set(f.events.filter(row => !row.ending && row.kind === 'stat').map(row => row.file))];
  for (const file of paths) assert.deepEqual(f.events.filter(row => row.ending && row.file === file).map(row => row.kind), ['stat', 'canonical', 'stat']);
  assert.equal(f.work.endCanonicalReads, paths.length);
  assert.ok(Object.values(f.work).every(value => typeof value === 'number'));
  assert.doesNotThrow(() => JSON.stringify(f.work));
});

async function neutralFile(t) {
  const parent = path.resolve(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, 'literal-private-reader-'));
  t.after(async () => {
    assert.equal(path.dirname(root), parent); assert.match(path.basename(root), /^literal-private-reader-/);
    const stat = await fs.lstat(root); assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
    await fs.rm(root, { recursive: true });
  });
  const file = path.join(root, 'opaque.json'); await fs.writeFile(file, '{"neutral":true}');
  return { root, file };
}
function actualReader(role) {
  const work = { byteReads: 0, deepComparisons: 0 };
  const acquire = async file => { work.byteReads++; return readRegular(file); };
  const compare = (a, b) => { work.deepComparisons++; return equal(a, b); };
  const factory = readers.get(role).create(fs, path, need, samePath, acquire, sha256, refValid, exact, digest, compare, json, proofReadWindow, plainPathWindow, markOpaqueScopeFailed);
  return { reader: factory(), work };
}

for (const role of roles) {
  test(`${role}: actual private five-field comparison does not deep-compare or serialize BigInts`, async t => {
    const { file } = await neutralFile(t), { reader, work } = actualReader(role);
    const first = await reader.read(file), again = await reader.read(file);
    assert.deepEqual(first.ref, again.ref); assert.equal(work.deepComparisons, 0);
    assert.deepEqual(Object.keys(first.ref).sort(), ['bytes', 'file', 'sha256']);
    assert.deepEqual(JSON.parse(JSON.stringify(first.ref)), first.ref);
    assert.deepEqual(Object.keys(first).sort(), ['raw', 'ref', 'value']);
    await reader.end(); await reader.read(file); await reader.end();
    assert.equal(work.byteReads, 5, 'No byte acquisition or either original end is removed.');
  });

  test(`${role}: actual private SHA/byte identity still rejects changed opaque bytes`, async t => {
    for (const next of ['{"neutral":TRUE}', '{"neutral":true,"extra":1}']) {
      const { file } = await neutralFile(t), { reader } = actualReader(role);
      await reader.read(file); await fs.writeFile(file, next);
      await assert.rejects(reader.read(file), /Evidence (?:drift in|changed in this) proof window/);
      await assert.rejects(reader.end(), /Pinned (?:original )?evidence changed/);
    }
  });

  test(`${role}: actual private dev/ino equality rejects an opaque same-byte inode replacement`, async t => {
    const { file } = await neutralFile(t), { reader } = actualReader(role), raw = await fs.readFile(file);
    await reader.read(file); await fs.rename(file, file + '.old'); await fs.writeFile(file, raw);
    await assert.rejects(reader.read(file), /Evidence (?:drift in|changed in this) proof window/);
  });

  test(`${role}: actual private dev/ino comparisons retain exact huge BigInt identity`, async t => {
    for (const key of ['dev', 'ino']) {
      const { file } = await neutralFile(t), lstat = fs.lstat.bind(fs);
      let step = 0n;
      const mock = t.mock.method(fs, 'lstat', async (target, ...options) => {
        const stat = await lstat(target, ...options);
        if (!samePath(target, file) || options[0]?.bigint !== true) return stat;
        return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { [key]: 2n ** 100n + step });
      });
      try {
        const { reader } = actualReader(role); await reader.read(file); step = 1n;
        await assert.rejects(reader.read(file), /Evidence (?:drift in|changed in this) proof window/);
      } finally { mock.mock.restore(); }
    }
  });
}
