// Neutral actual-FD acquisition tests and a bounded diagnostic benchmark only.
// This candidate is not integrated with any task, source evidence or gate.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { readRegular } from '../../lightweight/blind/common.mjs';
import { readRegularBound, readRegularSnapshot } from '../../lightweight/blind/readRegularBound.mjs';

const fields = ['dev', 'ino', 'mode', 'nlink', 'size', 'birthtimeNs', 'mtimeNs', 'ctimeNs'];
const face = stat => Object.fromEntries(fields.map(field => [field, stat[field]]));
const deferred = () => {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
};
async function fixture(t) {
  const parent = path.resolve(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, 'ap-bound-fd-'));
  const lstat = fs.lstat.bind(fs), rm = fs.rm.bind(fs);
  t.after(async () => {
    assert.equal(path.dirname(root), parent); assert.match(path.basename(root), /^ap-bound-fd-/);
    const stat = await lstat(root); assert(stat.isDirectory() && !stat.isSymbolicLink());
    await rm(root, { recursive: true });
  });
  const file = path.join(root, 'neutral.bin'), raw = Buffer.from('neutral bounded acquisition bytes');
  await fs.writeFile(file, raw);
  return { root, file, raw };
}

// Only wraps real handles returned by the original open promise. No fake stat,
// inode or bytes are supplied; failure ports below reject after real operations.
function observeHandles(t, hooks = {}) {
  const open = fs.open.bind(fs), restores = [];
  const work = { opens: 0, flags: [], stats: 0, reads: 0, closes: 0 };
  const om = t.mock.method(fs, 'open', async (...args) => {
    work.opens++; work.flags.push(args[1]);
    const handle = await open(...args);
    const stat = handle.stat.bind(handle), read = handle.readFile.bind(handle), close = handle.close.bind(handle);
    restores.push(t.mock.method(handle, 'stat', async (...values) => {
      work.stats++;
      assert.deepEqual(values, [{ bigint: true }]);
      const actual = await stat(...values);
      return hooks.stat ? hooks.stat(actual) : actual;
    }));
    restores.push(t.mock.method(handle, 'readFile', async (...values) => {
      work.reads++;
      const raw = await read(...values);
      return hooks.read ? hooks.read(raw) : raw;
    }));
    restores.push(t.mock.method(handle, 'close', async (...values) => {
      work.closes++;
      return close(...values);
    }));
    return handle;
  });
  return { work, restore() { om.mock.restore(); for (const value of restores) value.mock.restore(); } };
}

test('one actual open/FD stat/read/close binds the entire caller before face', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true });
  const lstat = fs.lstat.bind(fs), observed = observeHandles(t);
  let named = 0;
  const sm = t.mock.method(fs, 'lstat', async (...args) => { named++; return lstat(...args); });
  try {
    assert.deepEqual(await readRegularBound(f.file, before), f.raw);
    assert.deepEqual(observed.work, { opens: 1,
      flags: [constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)], stats: 1, reads: 1, closes: 1 });
    assert.equal(named, 0, 'candidate adds no named lookup; caller keeps its own two');
    assert.deepEqual(face(await lstat(f.file, { bigint: true })), face(before));
  } finally { sm.mock.restore(); observed.restore(); }
});

for (const field of fields) {
  test(`actual FD refuses ${field} mismatch before content read and still closes`, async t => {
    const f = await fixture(t), before = face(await fs.lstat(f.file, { bigint: true }));
    before[field] += 1n;
    const observed = observeHandles(t);
    try {
      await assert.rejects(readRegularBound(f.file, before), { code: 'FD_PIN_CHANGED' });
      assert.equal(observed.work.stats, 1); assert.equal(observed.work.reads, 0); assert.equal(observed.work.closes, 1);
    } finally { observed.restore(); }
  });
}

test('malformed before-stat is refused before any actual open', async t => {
  const f = await fixture(t), observed = observeHandles(t), actual = await fs.lstat(f.file, { bigint: true });
  try {
    for (const before of [null, {}, await fs.lstat(f.file), { ...face(actual), ino: Number(actual.ino) }]) {
      await assert.rejects(readRegularBound(f.file, before), { code: 'FD_BEFORE_REQUIRED' });
    }
    assert.equal(observed.work.opens, 0);
  } finally { observed.restore(); }
});

test('actual FD stat failure returns original failure object and drains close', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true });
  const expected = new Error('original stat port rejection after true FD stat');
  const observed = observeHandles(t, { stat: () => { throw expected; } });
  try {
    await assert.rejects(readRegularBound(f.file, before), error => error === expected);
    assert.equal(observed.work.stats, 1); assert.equal(observed.work.reads, 0); assert.equal(observed.work.closes, 1);
  } finally { observed.restore(); }
});

test('actual read failure returns original failure object and drains close', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true });
  const expected = new Error('original read port rejection after true FD read');
  const observed = observeHandles(t, { read: () => { throw expected; } });
  try {
    await assert.rejects(readRegularBound(f.file, before), error => error === expected);
    assert.equal(observed.work.stats, 1); assert.equal(observed.work.reads, 1); assert.equal(observed.work.closes, 1);
  } finally { observed.restore(); }
});

test('open failure is propagated without fictional stat/read/close', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true }), observed = observeHandles(t);
  try {
    await assert.rejects(readRegularBound(path.join(f.root, 'missing.bin'), before), { code: 'ENOENT' });
    assert.equal(observed.work.opens, 1); assert.equal(observed.work.stats, 0);
    assert.equal(observed.work.reads, 0); assert.equal(observed.work.closes, 0);
  } finally { observed.restore(); }
});

test('success and failure both wait for the actual original close promise to settle', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true }), open = fs.open.bind(fs);
  for (const fail of [false, true]) {
    const arrived = deferred(), gate = deferred(), failure = new Error('real stat completion failure');
    const restores = [];
    const om = t.mock.method(fs, 'open', async (...args) => {
      const handle = await open(...args), close = handle.close.bind(handle), stat = handle.stat.bind(handle);
      if (fail) restores.push(t.mock.method(handle, 'stat', async (...values) => {
        await stat(...values); throw failure;
      }));
      restores.push(t.mock.method(handle, 'close', async (...values) => {
        await close(...values); arrived.resolve(); await gate.promise;
      }));
      return handle;
    });
    let settled = false;
    const pending = readRegularBound(f.file, before).then(
      value => { settled = true; return value; }, error => { settled = true; return error; },
    );
    try {
      await arrived.promise;
      assert.equal(settled, false, 'completion cannot outrun the original close promise');
      gate.resolve();
      if (fail) assert.equal(await pending, failure); else assert.deepEqual(await pending, f.raw);
    } finally { gate.resolve(); await pending; om.mock.restore(); for (const value of restores) value.mock.restore(); }
  }
});

test('actual nonregular directory is never returned as file content', async t => {
  const f = await fixture(t), before = await fs.lstat(f.root, { bigint: true }), observed = observeHandles(t);
  try {
    await assert.rejects(readRegularBound(f.root, before), error => error.code === 'UNSAFE_FILE' || error.code === 'EISDIR');
    assert.equal(observed.work.opens, 1); assert.equal(observed.work.reads, 0);
    assert.equal(observed.work.closes, observed.work.stats, 'opened directory handle is closed; failed open has none');
  } finally { observed.restore(); }
});

test('single-link constraint is verified on actual FD rather than just supplied fields', async t => {
  const f = await fixture(t);
  await fs.link(f.file, path.join(f.root, 'hardlink.bin'));
  const before = await fs.lstat(f.file, { bigint: true }), observed = observeHandles(t);
  assert.equal(before.nlink, 2n);
  try {
    await assert.rejects(readRegularBound(f.file, before), { code: 'UNSAFE_FILE' });
    assert.equal(observed.work.stats, 1); assert.equal(observed.work.reads, 0); assert.equal(observed.work.closes, 1);
  } finally { observed.restore(); }
});

test('actual empty regular file retains original readable empty-buffer policy', async t => {
  const f = await fixture(t); await fs.writeFile(f.file, '');
  const before = await fs.lstat(f.file, { bigint: true });
  assert.equal((await readRegularBound(f.file, before)).length, 0);
});

test('a fresh invocation reacquires FD facts and does not retain returned Buffer bytes', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true }), observed = observeHandles(t);
  try {
    const first = await readRegularBound(f.file, before); first.fill(0);
    assert.deepEqual(await readRegularBound(f.file, await fs.lstat(f.file, { bigint: true })), f.raw);
    assert.equal(observed.work.opens, 2); assert.equal(observed.work.stats, 2);
    assert.equal(observed.work.reads, 2); assert.equal(observed.work.closes, 2);
  } finally { observed.restore(); }
});

test('expected face is private per invocation and cannot be changed during open await', async t => {
  const f = await fixture(t), before = face(await fs.lstat(f.file, { bigint: true }));
  const gate = deferred(), arrived = deferred(), open = fs.open.bind(fs);
  const om = t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args); arrived.resolve(); await gate.promise; return handle;
  });
  const pending = readRegularBound(f.file, before);
  try {
    await arrived.promise; before.ino += 1n; before.ctimeNs += 1n;
    gate.resolve(); assert.deepEqual(await pending, f.raw);
  } finally { gate.resolve(); await pending.catch(() => {}); om.mock.restore(); }
});

test('replacement specifically between named stat and open cannot read another inode', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true });
  const alternate = path.join(f.root, 'alternate.bin'), retained = path.join(f.root, 'retained.bin');
  await fs.writeFile(alternate, 'different neutral inode');
  const open = fs.open.bind(fs), rename = fs.rename.bind(fs);
  let reads = 0, closes = 0;
  const restores = [];
  const om = t.mock.method(fs, 'open', async (...args) => {
    await rename(f.file, retained); await rename(alternate, f.file);
    const handle = await open(...args);
    // Restore the original named inode before the FD stat. A named after-stat
    // alone would see A again, while this real open handle still points to B.
    await rename(f.file, alternate); await rename(retained, f.file);
    const read = handle.readFile.bind(handle), close = handle.close.bind(handle);
    restores.push(t.mock.method(handle, 'readFile', async (...values) => { reads++; return read(...values); }));
    restores.push(t.mock.method(handle, 'close', async (...values) => { closes++; return close(...values); }));
    return handle;
  });
  try {
    await assert.rejects(readRegularBound(f.file, before), { code: 'FD_PIN_CHANGED' });
    assert.equal(reads, 0); assert.equal(closes, 1);
    const after = await fs.lstat(f.file, { bigint: true });
    assert.equal(after.dev, before.dev); assert.equal(after.ino, before.ino);
    assert.equal(after.size, before.size); assert.equal(after.mtimeNs, before.mtimeNs);
  } finally { om.mock.restore(); for (const value of restores) value.mock.restore(); }
});

test('read must still be followed by the caller original fresh named after guard', async t => {
  const f = await fixture(t), before = await fs.lstat(f.file, { bigint: true });
  const raw = await readRegularBound(f.file, before);
  await fs.rename(f.file, path.join(f.root, 'original.bin'));
  await fs.writeFile(f.file, f.raw);
  const after = await fs.lstat(f.file, { bigint: true });
  assert.deepEqual(raw, f.raw);
  assert.equal(before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mtimeNs === after.mtimeNs && raw.length === Number(after.size), false,
  'FD read itself is not a current pathname or final proof');
});

test('snapshot preserves one fresh named bigint stat and one actual full-face FD stat', async t => {
  const f = await fixture(t), lstat = fs.lstat.bind(fs), observed = observeHandles(t), named = [];
  const sm = t.mock.method(fs, 'lstat', async (...args) => {
    named.push(args); return lstat(...args);
  });
  try {
    const result = await readRegularSnapshot(f.file);
    assert.deepEqual(Object.keys(result).sort(), ['before', 'raw']);
    assert.deepEqual(result.raw, f.raw);
    assert(result.before.isFile() && !result.before.isSymbolicLink() && result.before.nlink === 1n);
    for (const field of fields) assert.equal(typeof result.before[field], 'bigint');
    assert.deepEqual(named, [[f.file, { bigint: true }]]);
    assert.deepEqual(observed.work, { opens: 1, flags: [constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)],
      stats: 1, reads: 1, closes: 1 });
    const after = await fs.lstat(f.file, { bigint: true });
    assert.equal(named.length, 2, 'original caller named after still executes independently');
    assert.deepEqual(face(after), face(result.before));
  } finally { sm.mock.restore(); observed.restore(); }
});

test('snapshot real named leaf symbolic-link refusal is retained before open without relying on O_NOFOLLOW', async t => {
  const f = await fixture(t), target = path.join(f.root, 'target'), link = path.join(f.root, 'leaf-link');
  await fs.mkdir(target);
  await fs.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert((await fs.lstat(link, { bigint: true })).isSymbolicLink());
  const observed = observeHandles(t);
  try {
    await assert.rejects(readRegularSnapshot(link), { code: 'UNSAFE_FILE' });
    assert.equal(observed.work.opens, 0); assert.equal(observed.work.stats, 0);
    assert.equal(observed.work.reads, 0); assert.equal(observed.work.closes, 0);
  } finally { observed.restore(); }
});

test('snapshot named hardlink and directory refusal remains before any open', async t => {
  const f = await fixture(t);
  await fs.link(f.file, path.join(f.root, 'hardlink.bin'));
  const observed = observeHandles(t);
  try {
    for (const file of [f.file, f.root]) await assert.rejects(readRegularSnapshot(file), { code: 'UNSAFE_FILE' });
    assert.equal(observed.work.opens, 0); assert.equal(observed.work.stats, 0);
  } finally { observed.restore(); }
});

test('snapshot actual missing named stat preserves ENOENT and never opens', async t => {
  const f = await fixture(t), observed = observeHandles(t);
  try {
    await assert.rejects(readRegularSnapshot(path.join(f.root, 'missing.bin')), { code: 'ENOENT' });
    assert.equal(observed.work.opens, 0);
  } finally { observed.restore(); }
});

test('snapshot FD binding refuses an actual before/open ABA even when the pathname returns to A', async t => {
  const f = await fixture(t), alternate = path.join(f.root, 'alternate.bin'), retained = path.join(f.root, 'retained.bin');
  await fs.writeFile(alternate, 'different neutral inode');
  const observed = observeHandles(t), open = fs.open.bind(fs), rename = fs.rename.bind(fs);
  const om = t.mock.method(fs, 'open', async (...args) => {
    await rename(f.file, retained); await rename(alternate, f.file);
    const handle = await open(...args);
    await rename(f.file, alternate); await rename(retained, f.file);
    return handle;
  });
  try {
    await assert.rejects(readRegularSnapshot(f.file), { code: 'FD_PIN_CHANGED' });
    assert.equal(observed.work.opens, 1); assert.equal(observed.work.stats, 1);
    assert.equal(observed.work.reads, 0); assert.equal(observed.work.closes, 1);
  } finally { om.mock.restore(); observed.restore(); }
});

test('snapshot rejects actual same-inode content/size change between named and FD stats', async t => {
  const f = await fixture(t), observed = observeHandles(t), open = fs.open.bind(fs);
  const om = t.mock.method(fs, 'open', async (...args) => {
    await fs.writeFile(f.file, 'a larger neutral payload changed before open');
    return open(...args);
  });
  try {
    await assert.rejects(readRegularSnapshot(f.file), { code: 'FD_PIN_CHANGED' });
    assert.equal(observed.work.stats, 1); assert.equal(observed.work.reads, 0); assert.equal(observed.work.closes, 1);
  } finally { om.mock.restore(); observed.restore(); }
});

test('snapshot both stat/read failures retain original errors and await actual close', async t => {
  const f = await fixture(t);
  for (const phase of ['stat', 'read']) {
    const failure = new Error(`original ${phase} rejection after actual operation`);
    const observed = observeHandles(t, { [phase]: () => { throw failure; } });
    try {
      await assert.rejects(readRegularSnapshot(f.file), error => error === failure);
      assert.equal(observed.work.opens, 1); assert.equal(observed.work.stats, 1);
      assert.equal(observed.work.reads, phase === 'read' ? 1 : 0); assert.equal(observed.work.closes, 1);
    } finally { observed.restore(); }
  }
});

test('snapshot has no cross-operation stat or Buffer cache', async t => {
  const f = await fixture(t), observed = observeHandles(t), lstat = fs.lstat.bind(fs);
  let named = 0;
  const sm = t.mock.method(fs, 'lstat', async (...args) => { named++; return lstat(...args); });
  try {
    const first = await readRegularSnapshot(f.file); first.raw.fill(0);
    const nextBytes = Buffer.from('new neutral content for next independent invocation');
    await fs.writeFile(f.file, nextBytes);
    const second = await readRegularSnapshot(f.file);
    assert.deepEqual(second.raw, nextBytes); assert.notEqual(first.before, second.before);
    assert.equal(named, 2); assert.equal(observed.work.stats, 2);
    assert.equal(observed.work.reads, 2); assert.equal(observed.work.closes, 2);
  } finally { sm.mock.restore(); observed.restore(); }
});

if (process.env.AP_FD_BOUND_MICROBENCHMARK === '1') test('bounded Windows/POSIX actual-promise microbenchmark keeps both named caller guards', async t => {
  const f = await fixture(t);
  const iterations = 48, pairs = 3;
  const digest = raw => createHash('sha256').update(raw).digest('hex'), expectedHash = digest(f.raw);
  async function acquire(variant) {
    let before, raw;
    if (variant === 'snapshot') ({ before, raw } = await readRegularSnapshot(f.file));
    else {
      before = await fs.lstat(f.file, { bigint: true });
      raw = variant === 'bound' ? await readRegularBound(f.file, before) : await readRegular(f.file);
    }
    const after = await fs.lstat(f.file, { bigint: true });
    assert(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n);
    assert(before.dev === after.dev && before.ino === after.ino && before.size === after.size
      && before.mtimeNs === after.mtimeNs && raw.length === Number(after.size));
    assert.deepEqual(raw, f.raw); assert.equal(digest(raw), expectedHash);
  }
  const metadataCounts = {};
  for (const variant of ['original', 'bound', 'snapshot']) {
    const observed = observeHandles(t), lstat = fs.lstat.bind(fs);
    let named = 0;
    const sm = t.mock.method(fs, 'lstat', async (...args) => { named++; return lstat(...args); });
    try {
      await acquire(variant);
      metadataCounts[variant] = { namedStats: named, ...observed.work };
      assert.equal(named, variant === 'original' ? 3 : 2);
      assert.equal(observed.work.stats, variant === 'original' ? 0 : 1);
      assert.equal(observed.work.opens, 1); assert.equal(observed.work.reads, 1); assert.equal(observed.work.closes, 1);
    } finally { sm.mock.restore(); observed.restore(); }
  }
  async function sample(variant) {
    const started = performance.now();
    for (let index = 0; index < iterations; index++) await acquire(variant);
    return performance.now() - started;
  }
  // Warm all paths once, then balance order. Timings are informational,
  // not an acceptance gate or a claim about the full recursive proof graph.
  for (const variant of ['original', 'bound', 'snapshot']) await acquire(variant);
  const timings = { original: [], bound: [], snapshot: [] };
  for (const order of [['original', 'bound', 'snapshot'], ['snapshot', 'original', 'bound'], ['bound', 'snapshot', 'original']])
    for (const variant of order) timings[variant].push(await sample(variant));
  t.diagnostic(JSON.stringify({ observationOnly: true, platform: process.platform,
    iterationsPerSample: iterations, pairs, milliseconds: timings, actualMetadataCountsPerRead: metadataCounts,
    originalExtraMetadata: 'named non-bigint lstat', candidateExtraMetadata: 'actual FD bigint stat',
    timingsMeasuredWithoutCountHooks: true, callerNamedAfterRetained: true, actualBytesAndSHACompared: true,
    fullWorkflowPerformanceEstablished: false, qualificationEstablished: false }));
});
