// Actual reader source + neutral real files. No task, model, HTTP or verdict I/O.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { isDeepStrictEqual as equal } from 'node:util';
import { readRegular, samePath, sha256 } from '../../lightweight/blind/common.mjs';
import { readRegularBound } from '../../lightweight/blind/readRegularBound.mjs';
import { plainPathWindow } from '../../lightweight/blind/plainPathWindow.mjs';
import { proofReadWindow } from '../../lightweight/blind/proofReadWindow.mjs';
import { withOpaqueRefScope, observeOpaqueScopeJob, opaqueRefDigest, sameOpaqueRefFace,
  markOpaqueScopeFailed } from '../../lightweight/blind/opaqueRefScope.mjs';

const roles = ['unclaimedTransportContinuation', 'noAuthorTransportContinuation',
  'pausedReservedTransportContinuation', 'reservedUnstartedContinuation'];
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && equal(Object.keys(value).sort(), [...keys].sort());
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const refValid = value => exact(value, ['file', 'bytes', 'sha256']) && path.isAbsolute(value.file ?? '')
  && Number.isSafeInteger(value.bytes) && value.bytes > 0 && digest(value.sha256);
const need = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = raw => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw).replace(/^\uFEFF/, ''));
const turn = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
};
const factories = new Map();
for (const role of roles) {
  const source = await fs.readFile(new URL(`../../lightweight/blind/${role}.mjs`, import.meta.url), 'utf8');
  const start = source.indexOf('function reader() {'), end = source.indexOf('\nasync function names(', start);
  assert.ok(start >= 0 && end > start, `${role}: exact actual reader source required`);
  const body = source.slice(start, end);
  const build = Function('fs', 'path', 'need', 'samePath', 'readRegular', 'readRegularBound', 'sha256',
    'refValid', 'exact', 'digest', 'equal', 'json', 'proofReadWindow', 'plainPathWindow',
    'observeOpaqueScopeJob', 'opaqueRefDigest', 'sameOpaqueRefFace', 'markOpaqueScopeFailed',
    `${body}; return reader;`);
  factories.set(role, { body, source, build });
}

async function neutralFiles(t) {
  const parent = path.resolve(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, 'opaque-reader-neutral-'));
  t.after(async () => {
    assert.equal(path.dirname(root), parent);
    assert.match(path.basename(root), /^opaque-reader-neutral-/);
    const stat = await fs.lstat(root);
    assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
    await fs.rm(root, { recursive: true });
  });
  const first = path.join(root, 'one.json'), second = path.join(root, 'two.json');
  await fs.writeFile(first, '{"neutral":1}');
  await fs.writeFile(second, '{"neutral":2}');
  return { root, first, second };
}

function actualReader(role, { boundHook = null, regularHook = null, failPathEnd = null, pathEndHook = null } = {}) {
  const work = { bound: [], regular: [], named: [], windows: [] };
  const ports = { ...fs, lstat: async (file, options) => {
    work.named.push({ file, bigint: options?.bigint === true });
    return fs.lstat(file, options);
  } };
  const regular = async file => {
    work.regular.push(file);
    if (regularHook) await regularHook(file, work.regular.length);
    return readRegular(file);
  };
  const bound = async (file, before) => {
    work.bound.push(file);
    if (boundHook) await boundHook(file, before, work.bound.length);
    return readRegularBound(file, before);
  };
  const makePaths = options => {
    const row = { checks: 0, ends: 0, counts: {} };
    const original = plainPathWindow({ ...options, work: row.counts });
    work.windows.push(row);
    return {
      check: file => { row.checks++; return original.check(file); },
      end: async () => {
        row.ends++;
        if (pathEndHook) await pathEndHook(row);
        await original.end();
        if (failPathEnd) throw failPathEnd;
      },
    };
  };
  const reader = factories.get(role).build(ports, path, need, samePath, regular, bound, sha256,
    refValid, exact, digest, equal, json, proofReadWindow, makePaths,
    observeOpaqueScopeJob, opaqueRefDigest, sameOpaqueRefFace, markOpaqueScopeFailed)();
  return { reader, work };
}
const total = (rows, key) => rows.reduce((sum, row) => sum + row.work[key].length, 0);

test('all four actual reader sources select explicit opaque acquisition but keep original independent raw end', () => {
  for (const { body, source } of factories.values()) {
    assert.match(body, /readRegularBound\(file, before\)/);
    assert.match(body, /observeOpaqueScopeJob\(async \(\) =>/);
    assert.match(body, /const after = material\.after \?\? await fs\.lstat\(file, \{ bigint: true \}\)/);
    assert.match(body, /sameOpaqueRefFace\(before, after\)/);
    assert.match(body, /return \{ ref \};/);
    assert.match(body, /await proofReadWindow\(\[\.\.\.seen\.values\(\)\], (v|fact) => read\(\1\.file,/);
    assert.match(body, /await paths\.end\(\);[\s\S]*paths = plainPathWindow\(\{ need, samePath \}\)/);
    assert.match(source, /withOpaqueRefScope/);
  }
});

test('one actual owner shares initial digest across all roles and hits, while all four original byte/path ends run', async t => {
  const { first } = await neutralFiles(t), rows = roles.map(role => actualReader(role));
  await withOpaqueRefScope(async () => {
    const pin = (await rows[0].reader.readOpaque(first)).ref;
    for (const { reader } of rows) {
      assert.deepEqual(await reader.readOpaque(first, pin), { ref: pin });
      assert.deepEqual(await reader.readOpaque(first, pin), { ref: pin });
    }
    assert.equal(total(rows, 'bound'), 1);
    for (const { reader } of rows) await reader.end();
  });
  assert.equal(total(rows, 'bound'), 1);
  assert.equal(total(rows, 'regular'), 4);
  for (const { work } of rows) {
    assert.equal(work.windows[0].ends, 1);
    assert.ok(work.windows[0].counts.endCanonicalReads > 0);
    assert.ok(work.named.filter(row => row.file === first && row.bigint).length >= 6);
  }
});

test('actual concurrent cross-role pending joiners still take their own named after-stat and all ends', async t => {
  const { first } = await neutralFiles(t), began = deferred(), release = deferred();
  const rows = roles.map(role => actualReader(role, { boundHook: async () => { began.resolve(); await release.promise; } }));
  await withOpaqueRefScope(async () => {
    const jobs = rows.map(({ reader }) => reader.readOpaque(first));
    await began.promise;
    await turn();
    assert.equal(total(rows, 'bound'), 1);
    release.resolve();
    const refs = await Promise.all(jobs);
    for (const row of refs) assert.deepEqual(row, refs[0]);
    for (const { reader } of rows) await reader.end();
  });
  assert.equal(total(rows, 'bound'), 1);
  assert.equal(total(rows, 'regular'), 4);
  for (const { work } of rows) assert.equal(work.named.filter(row => row.file === first).length, 4);
});

test('ordinary actual read of an opaque target always acquires its real bytes and executes its real value parser', async t => {
  const { first } = await neutralFiles(t), rows = roles.map(role => actualReader(role));
  await withOpaqueRefScope(async () => {
    const opaque = await rows[0].reader.readOpaque(first);
    assert.deepEqual(Object.keys(opaque), ['ref']);
    for (const { reader } of rows) {
      const row = await reader.read(first, opaque.ref);
      assert.ok(Buffer.isBuffer(row.raw));
      assert.deepEqual(row.value(), { neutral: 1 });
      assert.notEqual(row.value(), row.value(), 'original parser is not a retained parsed object');
    }
    assert.equal(total(rows, 'regular'), 4);
    assert.equal(total(rows, 'bound'), 1);
    for (const { reader } of rows) await reader.end();
  });
  assert.equal(total(rows, 'regular'), 8);
});

test('nested captures borrow only current owner; distinct owners and outside-scope calls each truly reacquire', async t => {
  const { first } = await neutralFiles(t), { reader, work } = actualReader(roles[0]);
  await withOpaqueRefScope(async () => {
    await reader.readOpaque(first);
    await withOpaqueRefScope(() => reader.readOpaque(first));
    await reader.end();
  });
  assert.equal(work.bound.length, 1);
  await withOpaqueRefScope(async () => { await reader.readOpaque(first); await reader.end(); });
  assert.equal(work.bound.length, 2);
  await reader.readOpaque(first); await reader.readOpaque(first); await reader.end();
  assert.equal(work.bound.length, 4);
  assert.equal(work.regular.length, 3);
});

for (const role of roles) {
  test(`${role}: explicit digest/size/shape pin mismatch poisons owner even when caller catches`, async t => {
    const { first } = await neutralFiles(t);
    const actual = await fs.readFile(first);
    const pin = { file: first, bytes: actual.length, sha256: sha256(actual) };
    for (const wrong of [{ ...pin, sha256: '0'.repeat(64) }, { ...pin, bytes: pin.bytes + 1 }, { ...pin, extra: true }]) {
      const { reader } = actualReader(role);
      let original;
      await assert.rejects(withOpaqueRefScope(async () => {
        await reader.readOpaque(first, wrong).catch(error => { original = error; });
        return true;
      }), error => error === original && /Pinned (?:original )?evidence changed/.test(error.message));
    }
  });

  test(`${role}: same-byte inode replacement cannot reuse an owner digest or erase seen identity`, async t => {
    const { first } = await neutralFiles(t), { reader } = actualReader(role);
    let original;
    await assert.rejects(withOpaqueRefScope(async () => {
      const pin = (await reader.readOpaque(first)).ref;
      const raw = await fs.readFile(first);
      await fs.rename(first, first + '.original'); await fs.writeFile(first, raw);
      await reader.readOpaque(first, pin).catch(error => { original = error; });
      return true;
    }), error => error === original && /identity drifted|changed|proof window/i.test(error.message));
  });

  test(`${role}: same-size changed SHA is rejected by fresh acquisition against original seen pin`, async t => {
    const { first } = await neutralFiles(t), { reader } = actualReader(role);
    const pin = (await reader.readOpaque(first)).ref;
    await fs.writeFile(first, '{"neutral":9}');
    await assert.rejects(withOpaqueRefScope(() => reader.readOpaque(first, pin)), /Pinned (?:original )?evidence changed/);
    await assert.rejects(reader.end(), /Pinned (?:original )?evidence changed/);
  });

  test(`${role}: changed size cannot hit an earlier opaque digest`, async t => {
    const { first } = await neutralFiles(t), { reader } = actualReader(role);
    await assert.rejects(withOpaqueRefScope(async () => {
      await reader.readOpaque(first);
      await fs.appendFile(first, ' ');
      await reader.readOpaque(first);
    }), /identity drifted|changed/i);
  });

  test(`${role}: all ordinary repeated ends remain true raw fences after post-end opaque and parsed reads`, async t => {
    const { first } = await neutralFiles(t), { reader, work } = actualReader(role);
    await withOpaqueRefScope(async () => {
      const pin = (await reader.readOpaque(first)).ref;
      await reader.end();
      assert.deepEqual(await reader.readOpaque(first, pin), { ref: pin });
      assert.deepEqual((await reader.read(first, pin)).value(), { neutral: 1 });
      await reader.end(); await reader.end();
    });
    assert.equal(work.bound.length, 1);
    assert.equal(work.regular.length, 4);
    assert.deepEqual(work.windows.map(row => row.ends), [1, 1, 1, 0]);
    for (const row of work.windows.slice(0, 3)) assert.ok(row.counts.endCanonicalReads > 0);
  });

  test(`${role}: original end notices byte drift and cannot return a successful owner result`, async t => {
    const { first } = await neutralFiles(t), { reader, work } = actualReader(role);
    await assert.rejects(withOpaqueRefScope(async () => {
      await reader.readOpaque(first);
      await fs.writeFile(first, '{"neutral":9}');
      await reader.end();
      return true;
    }), /Pinned (?:original )?evidence changed/);
    assert.equal(work.regular.length, 1, 'original byte end genuinely attempted acquisition');
    assert.equal(work.windows.length, 1, 'failed raw end never resets the path window');
  });

  test(`${role}: genuine path-end refusal cannot pass or reset after the genuine raw end`, async t => {
    const { first } = await neutralFiles(t), expected = new Error('neutral path end refusal');
    const { reader, work } = actualReader(role, { failPathEnd: expected });
    await assert.rejects(withOpaqueRefScope(async () => {
      await reader.readOpaque(first); await reader.end(); return true;
    }), error => error === expected);
    assert.equal(work.regular.length, 1);
    assert.equal(work.windows[0].ends, 1);
    assert.ok(work.windows[0].counts.endCanonicalReads > 0);
    assert.equal(work.windows.length, 1);
    await assert.rejects(reader.readOpaque(first), /closing or closed/);
  });

  test(`${role}: caught original raw/path end failures still reject the owner rather than inventing success`, async t => {
    const { first, second } = await neutralFiles(t);
    const rawCase = actualReader(role);
    let rawError;
    await assert.rejects(withOpaqueRefScope(async () => {
      await rawCase.reader.readOpaque(first);
      await fs.writeFile(first, '{"neutral":9}');
      await rawCase.reader.end().catch(error => { rawError = error; });
      return true;
    }), error => error === rawError && /Pinned (?:original )?evidence changed/.test(error.message));
    assert.equal(rawCase.work.regular.length, 1);
    assert.equal(rawCase.work.windows.length, 1);
    const pathError = new Error('neutral caught real path-end refusal');
    const pathCase = actualReader(role, { failPathEnd: pathError });
    await assert.rejects(withOpaqueRefScope(async () => {
      await pathCase.reader.readOpaque(second);
      await pathCase.reader.end().catch(error => assert.equal(error, pathError));
      return true;
    }), error => error === pathError);
    assert.equal(pathCase.work.regular.length, 1);
    assert.equal(pathCase.work.windows[0].ends, 1);
    assert.ok(pathCase.work.windows[0].counts.endCanonicalReads > 0);
    assert.equal(pathCase.work.windows.length, 1);
  });
}

test('actual ancestor replacement is refused even when the target bytes are identical', async t => {
  const { root } = await neutralFiles(t), parent = path.join(root, 'original-parent');
  await fs.mkdir(parent); const target = path.join(parent, 'neutral.json');
  await fs.writeFile(target, '{"neutral":1}');
  const { reader } = actualReader(roles[0]);
  await assert.rejects(withOpaqueRefScope(async () => {
    await reader.readOpaque(target);
    await fs.rename(parent, parent + '.old'); await fs.mkdir(parent);
    await fs.writeFile(target, '{"neutral":1}');
    await reader.readOpaque(target);
  }), /ancestor identity changed|identity drifted|changed/i);
});

test('actual directory junction/symlink redirection is refused rather than borrowing an opaque digest', async t => {
  const { root } = await neutralFiles(t), parent = path.join(root, 'plain-parent');
  await fs.mkdir(parent); const target = path.join(parent, 'neutral.json');
  await fs.writeFile(target, '{"neutral":1}');
  const first = actualReader(roles[0]), next = actualReader(roles[1]);
  await assert.rejects(withOpaqueRefScope(async () => {
    await first.reader.readOpaque(target);
    const moved = parent + '.old'; await fs.rename(parent, moved);
    await fs.symlink(moved, parent, process.platform === 'win32' ? 'junction' : 'dir');
    await next.reader.readOpaque(target);
  }), /Redirected evidence path/);
});

test('FD-bound real acquisition refuses named replacement between reader before and actual open', async t => {
  const { first } = await neutralFiles(t);
  const { reader, work } = actualReader(roles[0], { boundHook: async file => {
    const raw = await fs.readFile(file); await fs.rename(file, file + '.old'); await fs.writeFile(file, raw);
  } });
  await assert.rejects(withOpaqueRefScope(() => reader.readOpaque(first)), { code: 'FD_PIN_CHANGED' });
  assert.equal(work.bound.length, 1);
});

test('a late actual readOpaque job is drained before owner rejects; no detached success or late acquisition', async t => {
  const { first } = await neutralFiles(t), began = deferred(), release = deferred();
  let completed = false, settled = false, job;
  const { reader, work } = actualReader(roles[0], { boundHook: async () => {
    began.resolve(); await release.promise; completed = true;
  } });
  const outcome = withOpaqueRefScope(async () => {
    job = reader.readOpaque(first); void job.catch(() => {});
    await began.promise; return true;
  }).then(value => { settled = true; return { value }; }, error => { settled = true; return { error }; });
  await began.promise; await turn();
  assert.equal(settled, false); assert.equal(completed, false);
  release.resolve();
  const result = await outcome;
  assert.equal(result.error?.code, 'OPAQUE_REF_SCOPE_CHANGED');
  await assert.rejects(job, { code: 'OPAQUE_REF_SCOPE_CHANGED' });
  assert.equal(completed, true); assert.equal(work.bound.length, 1);
});

test('an actual original acquisition error does not short-circuit independent later jobs or become another error', async t => {
  const { first, second } = await neutralFiles(t), expected = new Error('neutral original acquire refusal');
  const failing = actualReader(roles[0], { boundHook: async () => { throw expected; } });
  const other = actualReader(roles[1]);
  await assert.rejects(withOpaqueRefScope(async () => {
    await failing.reader.readOpaque(first).catch(error => assert.equal(error, expected));
    assert.deepEqual((await other.reader.readOpaque(second)).ref.bytes, (await fs.stat(second)).size);
    await other.reader.end();
    return true;
  }), error => error === expected);
  assert.equal(other.work.bound.length, 1);
  assert.equal(other.work.regular.length, 1);
});
