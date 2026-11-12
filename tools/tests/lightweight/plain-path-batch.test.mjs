// Neutral acquisition tests. Actual temporary paths and original FS promises
// are used throughout; no task, author, HTTP, content or qualification read.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { plainPathBatch } from '../../lightweight/blind/plainPathBatch.mjs';

const need = (value, message) => { if (!value) throw new Error(message); };
const samePath = (a, b) => process.platform === 'win32'
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b);
const options = { need, samePath, message: 'Redirected neutral path.' };
const turn = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function pathsOf(file) {
  const entries = [];
  for (let at = path.resolve(file);;) {
    entries.push(at);
    const parent = path.dirname(at);
    if (parent === at) return entries;
    at = parent;
  }
}
async function fixture(t, depth = 2) {
  const parent = path.resolve(os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, 'ap-plain-batch-'));
  const lstat = fs.lstat.bind(fs), rm = fs.rm.bind(fs);
  t.after(async () => {
    assert.equal(path.dirname(root), parent);
    assert.match(path.basename(root), /^ap-plain-batch-/);
    const stat = await lstat(root);
    assert(stat.isDirectory() && !stat.isSymbolicLink());
    await rm(root, { recursive: true });
  });
  let directory = root;
  for (let i = 0; i < depth; i++) {
    directory = path.join(directory, `level-${i}`);
    await fs.mkdir(directory);
  }
  const file = path.join(directory, 'neutral-empty.bin');
  await fs.writeFile(file, '');
  return { root, directory, file, entries: pathsOf(file) };
}

test('fixed leaf-to-root paths each perform original non-bigint stat then canonical check', async t => {
  const f = await fixture(t);
  const lstat = fs.lstat.bind(fs), realpath = fs.realpath.bind(fs);
  const stats = [], canonical = [], order = new Map();
  const sm = t.mock.method(fs, 'lstat', async (...args) => {
    assert.equal(args.length, 1, 'the original non-bigint call has no options');
    stats.push(args[0]);
    const stat = await lstat(...args);
    assert.equal(typeof stat.dev, 'number');
    order.set(args[0], 'stat');
    return stat;
  });
  const rm = t.mock.method(fs, 'realpath', async (...args) => {
    assert.equal(args.length, 1);
    assert.equal(order.get(args[0]), 'stat');
    const value = await realpath(...args);
    canonical.push(args[0]); order.set(args[0], 'canonical');
    return value;
  });
  try {
    assert.equal(await plainPathBatch(f.file, options), undefined);
    assert.deepEqual(stats, f.entries, 'initial scheduling retains fixed path index order');
    assert.deepEqual(new Set(canonical), new Set(f.entries));
    assert.equal(canonical.length, f.entries.length);
  } finally { sm.mock.restore(); rm.mock.restore(); }
});

test('empty file and directory are both valid plain paths without any content access', async t => {
  const f = await fixture(t);
  const rm = t.mock.method(fs, 'readFile', () => { throw new Error('Unexpected content read.'); });
  const om = t.mock.method(fs, 'open', () => { throw new Error('Unexpected content open.'); });
  try {
    assert.equal(await plainPathBatch(f.file, options), undefined);
    assert.equal(await plainPathBatch(f.directory, options), undefined);
  } finally { rm.mock.restore(); om.mock.restore(); }
});

test('relative input resolves exactly as the original path walk', async t => {
  const f = await fixture(t), observed = [];
  const lstat = fs.lstat.bind(fs);
  const sm = t.mock.method(fs, 'lstat', async (...args) => {
    observed.push(args[0]); return lstat(...args);
  });
  try {
    await plainPathBatch(path.relative(process.cwd(), f.file), options);
    assert.deepEqual(observed, f.entries);
  } finally { sm.mock.restore(); }
});

test('each independent invocation reacquires all stat and canonical facts', async t => {
  const f = await fixture(t), stats = new Map(), canonical = new Map();
  const lstat = fs.lstat.bind(fs), realpath = fs.realpath.bind(fs);
  const sm = t.mock.method(fs, 'lstat', async (...args) => {
    stats.set(args[0], (stats.get(args[0]) ?? 0) + 1); return lstat(...args);
  });
  const rm = t.mock.method(fs, 'realpath', async (...args) => {
    canonical.set(args[0], (canonical.get(args[0]) ?? 0) + 1); return realpath(...args);
  });
  try {
    await plainPathBatch(f.file, options);
    await plainPathBatch(f.file, options);
    for (const entry of f.entries) {
      assert.equal(stats.get(entry), 2); assert.equal(canonical.get(entry), 2);
    }
  } finally { sm.mock.restore(); rm.mock.restore(); }
});

test('original bounded proof reader starts at most eight complete path callbacks', async t => {
  const f = await fixture(t, 12);
  assert(f.entries.length > 8);
  const lstat = fs.lstat.bind(fs), realpath = fs.realpath.bind(fs);
  const firstEight = deferred(), release = deferred();
  let started = 0, active = 0, maximum = 0;
  const sm = t.mock.method(fs, 'lstat', async (...args) => {
    started++; active++; maximum = Math.max(maximum, active);
    return lstat(...args);
  });
  let held = 0;
  const rm = t.mock.method(fs, 'realpath', async (...args) => {
    const value = await realpath(...args);
    if (++held <= 8) {
      if (held === 8) firstEight.resolve();
      await release.promise;
    }
    active--;
    return value;
  });
  const pending = plainPathBatch(f.file, options);
  try {
    await firstEight.promise;
    assert.equal(started, 8, 'ninth complete path job cannot start while eight are held');
    assert.equal(active, 8);
    release.resolve(); await pending;
    assert.equal(started, f.entries.length);
    assert.equal(maximum, 8);
    assert.equal(active, 0);
  } finally { release.resolve(); await pending.catch(() => {}); sm.mock.restore(); rm.mock.restore(); }
});

test('lowest path index error wins after every fixed path is drained', async t => {
  const f = await fixture(t, 12), gate = deferred(), leafArrived = deferred();
  const realpath = fs.realpath.bind(fs), lstat = fs.lstat.bind(fs);
  const lower = new Error('earlier leaf error'), higher = new Error('later parent error');
  const started = [];
  const sm = t.mock.method(fs, 'lstat', async (...args) => {
    started.push(args[0]); return lstat(...args);
  });
  const rm = t.mock.method(fs, 'realpath', async (...args) => {
    const value = await realpath(...args);
    if (samePath(args[0], f.entries[0])) {
      leafArrived.resolve(); await gate.promise; throw lower;
    }
    if (samePath(args[0], f.entries[1])) throw higher;
    return value;
  });
  let settled = false;
  const pending = plainPathBatch(f.file, options).then(
    () => { settled = true; return null; }, error => { settled = true; return error; },
  );
  try {
    await leafArrived.promise; await turn();
    assert.equal(settled, false, 'earlier original promise is still held');
    gate.resolve(); assert.equal(await pending, lower, 'return the exact lowest-index failure object');
    assert.deepEqual(started, f.entries, 'failure does not silently skip later fixed work');
  } finally { gate.resolve(); await pending; sm.mock.restore(); rm.mock.restore(); }
});

test('an early failure cannot return while a separately started original FS promise is held', async t => {
  const f = await fixture(t), gate = deferred(), arrived = deferred();
  const realpath = fs.realpath.bind(fs), canonical = [];
  const expected = new Error('neutral leaf acquisition failure');
  const rm = t.mock.method(fs, 'realpath', async (...args) => {
    const value = await realpath(...args); canonical.push(args[0]);
    if (samePath(args[0], f.entries[0])) throw expected;
    if (samePath(args[0], f.entries[1])) { arrived.resolve(); await gate.promise; }
    return value;
  });
  let settled = false;
  const pending = plainPathBatch(f.file, options).then(
    () => { settled = true; return null; }, error => { settled = true; return error; },
  );
  try {
    await arrived.promise; await turn(); assert.equal(settled, false);
    gate.resolve(); assert.equal(await pending, expected);
    assert.equal(canonical.length, f.entries.length);
  } finally { gate.resolve(); await pending; rm.mock.restore(); }
});

test('real missing leaf preserves ENOENT and still acquires all ancestor paths', async t => {
  const f = await fixture(t), missing = path.join(f.directory, 'missing.bin');
  const lstat = fs.lstat.bind(fs), stats = [];
  const sm = t.mock.method(fs, 'lstat', async (...args) => {
    stats.push(args[0]); return lstat(...args);
  });
  try {
    await assert.rejects(plainPathBatch(missing, options), error => error.code === 'ENOENT');
    assert.deepEqual(stats, pathsOf(missing));
  } finally { sm.mock.restore(); }
});

test('real redirected leaf short-circuits realpath without skipping other ancestor jobs', async t => {
  const f = await fixture(t), target = path.join(f.root, 'target'), link = path.join(f.root, 'redirect');
  await fs.mkdir(target);
  await fs.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  const realpath = fs.realpath.bind(fs), canonical = [];
  const rm = t.mock.method(fs, 'realpath', async (...args) => {
    canonical.push(args[0]); return realpath(...args);
  });
  try {
    await assert.rejects(plainPathBatch(link, options), { message: options.message });
    assert(!canonical.some(file => samePath(file, link)), 'symlink is rejected before realpath call');
    assert.equal(canonical.length, pathsOf(link).length - 1);
  } finally { rm.mock.restore(); }
});

test('a real ancestor junction is refused even when leaf stat itself is regular', async t => {
  const f = await fixture(t), target = path.join(f.root, 'target'), link = path.join(f.root, 'redirect');
  await fs.mkdir(target);
  await fs.writeFile(path.join(target, 'opaque.bin'), '');
  await fs.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert((await fs.lstat(path.join(link, 'opaque.bin'))).isFile());
  await assert.rejects(plainPathBatch(path.join(link, 'opaque.bin'), options), { message: options.message });
});

test('caller need gets its original message and false condition after real canonical comparison', async t => {
  const f = await fixture(t), expected = new Error('caller-owned rejection');
  let falseSeen = 0, trueSeen = 0;
  await assert.rejects(plainPathBatch(f.file, {
    message: 'specific caller message',
    samePath: (a, b) => samePath(a, b) && !samePath(b, f.file),
    need: (value, message) => {
      assert.equal(message, 'specific caller message');
      if (value) { trueSeen++; return; }
      falseSeen++; throw expected;
    },
  }), error => error === expected);
  assert.equal(falseSeen, 1); assert.equal(trueSeen, f.entries.length - 1);
});

test('invalid input preserves native resolve rejection without any filesystem access', async t => {
  let touched = false;
  const sm = t.mock.method(fs, 'lstat', () => { touched = true; throw new Error('unexpected acquisition'); });
  try {
    await assert.rejects(plainPathBatch(null, options), TypeError);
    assert.equal(touched, false);
  } finally { sm.mock.restore(); }
});
