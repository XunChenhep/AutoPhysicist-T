// Only the synthetic fixture helper is evaluated. No protocol, task, model or API executes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { proofReadWindow } from '../../lightweight/blind/proofReadWindow.mjs';

const source = await fs.readFile(new URL('../../../server/tests/lightweight/blindPausedReservedTransportContinuation.test.ts', import.meta.url), 'utf8');
const start = source.indexOf('async function imageFixture(');
const end = source.indexOf('async function independentPausedFixture(', start);
assert.ok(start >= 0 && end > start);
const helperBody = stripTypeScriptTypes(source.slice(start, end), { mode: 'strip' });
const helpers = ports => Function('fs', 'path', 'assert', 'fixtureReadWindow', `${helperBody}; return { imageFixture, restoreFixture };`)(ports, path, assert, proofReadWindow);
const defer = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function virtualTree(count = 19) {
  const root = path.resolve(os.tmpdir(), 'paused-fixture-neutral-virtual-only');
  const names = Array.from({ length: count }, (_, index) => `${String(index).padStart(3, '0')}.bin`);
  const files = new Map(names.map((name, index) => [path.join(root, name), { raw: Buffer.from(`neutral ${index}`), atime: new Date(10_000 + index), mtime: new Date(20_000 + index) }]));
  const counts = { stat: 0, read: 0, write: 0, utimes: 0, readdir: 0, active: 0, maxActive: 0, readFinished: 0, writeFinished: 0 };
  let readHook = null, writeHook = null;
  const ports = {
    async readdir(directory) {
      assert.equal(directory, root); counts.readdir += 1;
      return names.map(name => ({ name, isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true }));
    },
    async stat(file) { counts.stat += 1; assert.ok(files.has(file)); return { ...files.get(file), raw: undefined }; },
    async readFile(file) {
      counts.read += 1; counts.active += 1; counts.maxActive = Math.max(counts.maxActive, counts.active);
      try { if (readHook) await readHook(file); return Buffer.from(files.get(file).raw); }
      finally { counts.active -= 1; counts.readFinished += 1; }
    },
    async writeFile(file, raw) {
      counts.write += 1; counts.active += 1; counts.maxActive = Math.max(counts.maxActive, counts.active);
      try { if (writeHook) await writeHook(file); files.set(file, { ...files.get(file), raw: Buffer.from(raw) }); }
      finally { counts.active -= 1; counts.writeFinished += 1; }
    },
    async utimes(file, atime, mtime) { counts.utimes += 1; Object.assign(files.get(file), { atime, mtime }); },
    async rm() { assert.fail('no removal needed in this neutral window'); },
    async mkdir() { assert.fail('no directory creation needed in this neutral window'); },
  };
  return { root, names, files, counts, ports, ...helpers(ports), onRead: fn => { readHook = fn; }, onWrite: fn => { writeHook = fn; } };
}

test('all historical assertions and positive/negative case bodies remain exact outside the two approved fixture helpers', () => {
  const normalized = source.replace(/\r\n/g, '\n').replace("const { proofReadWindow: fixtureReadWindow } = await load('proofReadWindow.mjs');\n", '');
  const a = normalized.indexOf('async function imageFixture('), b = normalized.indexOf('async function independentPausedFixture(', a);
  assert.equal(createHash('sha256').update(normalized.slice(0, a) + normalized.slice(b)).digest('hex'),
    '60ed6cf1af2ae0583f031a7a0220bc79c266bc60950396e60f7652189d0f9d81');
});

test('capture really reads/stat-checks every file and preserves deterministic original insertion order with at most eight jobs', async () => {
  const f = virtualTree();
  f.onRead(file => new Promise(resolve => setTimeout(resolve, Number(path.basename(file).slice(0, 3)) % 3)));
  const image = await f.imageFixture(f.root);
  assert.equal(f.counts.stat, f.names.length);
  assert.equal(f.counts.read, f.names.length);
  assert.equal(f.counts.readFinished, f.names.length);
  assert.equal(f.counts.active, 0);
  assert.equal(f.counts.maxActive, 8);
  assert.deepEqual([...image.files.keys()], f.names);
  assert.deepEqual(image.dirs, []);
  for (const name of f.names) assert.deepEqual(image.files.get(name), f.files.get(path.join(f.root, name)));
});

test('capture failure drains every started/read job and returns the original earliest error, not the first completion', async () => {
  const f = virtualTree(12), delayed = defer(), started = defer(), failure = new Error('original first failure'), later = new Error('later failure');
  f.onRead(async file => {
    const index = Number(path.basename(file).slice(0, 3));
    if (index === 0) { started.resolve(); await delayed.promise; }
    if (index === 1) throw failure;
    if (index === 3) throw later;
  });
  let finished = false;
  const capture = f.imageFixture(f.root).then(value => ({ value }), caught => ({ caught })).finally(() => { finished = true; });
  await started.promise; await settle();
  assert.equal(finished, false);
  assert.ok(f.counts.active > 0);
  delayed.resolve();
  assert.equal((await capture).caught, failure);
  assert.equal(f.counts.read, 12);
  assert.equal(f.counts.readFinished, 12);
  assert.equal(f.counts.active, 0);
});

test('restore keeps every byte/mtime/write assertion and its final complete independent capture', async () => {
  const f = virtualTree(17), image = await f.imageFixture(f.root);
  for (const row of f.files.values()) { row.raw = Buffer.from('neutral changed bytes'); row.mtime = new Date(99_999); }
  f.onWrite(() => new Promise(resolve => setTimeout(resolve, 1)));
  const previousReads = f.counts.read;
  await f.restoreFixture(f.root, image);
  assert.equal(f.counts.write, 17);
  assert.equal(f.counts.utimes, 17);
  assert.equal(f.counts.writeFinished, 17);
  assert.equal(f.counts.read - previousReads, 34); // present AND independent restored full snapshots
  assert.equal(f.counts.active, 0);
  assert.equal(f.counts.maxActive, 8);
  for (const name of f.names) assert.deepEqual(f.files.get(path.join(f.root, name)), image.files.get(name));
});

test('restore failed write drains all other writes and cannot claim a restored image before they finish', async () => {
  const f = virtualTree(12), image = await f.imageFixture(f.root), delayed = defer(), started = defer(), failure = new Error('original write failed');
  for (const row of f.files.values()) row.raw = Buffer.from('changed neutral bytes');
  f.onWrite(async file => {
    const index = Number(path.basename(file).slice(0, 3));
    if (index === 0) { started.resolve(); await delayed.promise; }
    if (index === 1) throw failure;
  });
  const previousReads = f.counts.read;
  let finished = false;
  const restore = f.restoreFixture(f.root, image).then(value => ({ value }), caught => ({ caught })).finally(() => { finished = true; });
  await started.promise; await settle();
  assert.equal(finished, false);
  delayed.resolve();
  assert.equal((await restore).caught, failure);
  assert.equal(f.counts.write, 12);
  assert.equal(f.counts.writeFinished, 12);
  assert.equal(f.counts.utimes, 11);
  assert.equal(f.counts.read - previousReads, 12); // no final success snapshot is reached
  assert.equal(f.counts.active, 0);
});

test('mtime-only drift still calls the original repair without rewriting unchanged bytes', async () => {
  const f = virtualTree(10), image = await f.imageFixture(f.root);
  for (const row of f.files.values()) row.mtime = new Date(90_000);
  await f.restoreFixture(f.root, image);
  assert.equal(f.counts.write, 0);
  assert.equal(f.counts.utimes, 10);
  for (const name of f.names) assert.deepEqual(f.files.get(path.join(f.root, name)), image.files.get(name));
});

test('unchanged restored file is still independently recaptured and asserted, not cached', async () => {
  const f = virtualTree(10), image = await f.imageFixture(f.root), old = f.counts.read;
  await f.restoreFixture(f.root, image);
  assert.equal(f.counts.write, 0);
  assert.equal(f.counts.utimes, 0);
  assert.equal(f.counts.read - old, 20);
});

test('capture preserves rejection of redirected and nonregular fixture entries', async () => {
  for (const symbolic of [true, false]) {
    const f = virtualTree(1);
    f.ports.readdir = async () => [{ name: '000.bin', isSymbolicLink: () => symbolic, isDirectory: () => false, isFile: () => false }];
    await assert.rejects(f.imageFixture(f.root), { code: 'ERR_ASSERTION' });
    assert.equal(f.counts.read, 0);
    assert.equal(f.counts.active, 0);
  }
});

test('real temporary synthetic tree retains all byte/namespace/mtime checks after bounded restoring', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'paused-fixture-batch-neutral-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const { imageFixture, restoreFixture } = helpers(fs);
  await fs.mkdir(path.join(root, 'nested'));
  for (let index = 0; index < 11; index += 1) await fs.writeFile(path.join(root, index % 2 ? 'nested' : '', `${index}.bin`), `neutral ${index}`, { flag: 'wx' });
  const image = await imageFixture(root);
  await fs.writeFile(path.join(root, 'nested', '1.bin'), 'neutral changed');
  await fs.writeFile(path.join(root, 'extra.bin'), 'neutral extra', { flag: 'wx' });
  await fs.mkdir(path.join(root, 'extra-directory'));
  await restoreFixture(root, image);
  const restored = await imageFixture(root);
  assert.deepEqual([...restored.files.keys()].sort(), [...image.files.keys()].sort());
  assert.deepEqual(restored.dirs, image.dirs);
  for (const [file, before] of image.files) {
    assert.deepEqual(restored.files.get(file).raw, before.raw);
    assert.equal(restored.files.get(file).mtime.toISOString(), before.mtime.toISOString());
  }
});
