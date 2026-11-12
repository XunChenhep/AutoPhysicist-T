// Neutral scope mechanics only. No task, scientific payload, gate or model.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { markOpaqueScopeFailed, observeOpaqueScopeJob, opaqueRefDigest, sameOpaqueRefFace,
  withOpaqueRefScope } from '../../lightweight/blind/opaqueRefScope.mjs';
import { proofReadWindow } from '../../lightweight/blind/proofReadWindow.mjs';

const raw = Buffer.from('neutral bytes'), sha256 = createHash('sha256').update(raw).digest('hex');
const file = path.join(os.tmpdir(), 'neutral-opaque-ref.bin');
const fields = ['dev', 'ino', 'mode', 'nlink', 'size', 'birthtimeNs', 'mtimeNs', 'ctimeNs'];
const face = () => ({ dev: 1n, ino: 23n, mode: 0o100600n, nlink: 1n, size: BigInt(raw.length),
  birthtimeNs: 7n, mtimeNs: 8n, ctimeNs: 9n });
const material = before => ({ bytes: raw.length, sha256, after: { ...before } });
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const turn = () => new Promise(resolve => setImmediate(resolve));

test('opaque digest returns only transient after + digest, never raw/value or qualification', async () => {
  const before = face(), after = { ...before };
  await withOpaqueRefScope(async () => {
    const first = await opaqueRefDigest(file, before, async () => ({ bytes: raw.length, sha256, after }));
    assert.deepEqual(first, { bytes: raw.length, sha256, after }); assert.equal(first.after, after);
    const hit = await opaqueRefDigest(file, face(), async () => { throw new Error('unexpected byte acquire'); });
    assert.deepEqual(hit, { bytes: raw.length, sha256, after: null });
    assert(!Object.hasOwn(first, 'raw') && !Object.hasOwn(first, 'value'));
  });
});

test('nested read-only captures borrow facts only inside the one owner operation', async () => {
  let acquired = 0;
  const acquire = async () => { acquired++; return material(face()); };
  const result = {};
  assert.equal(await withOpaqueRefScope(async () => {
    await opaqueRefDigest(file, face(), acquire);
    await withOpaqueRefScope(async () => { assert.equal((await opaqueRefDigest(file, face(), acquire)).after, null); });
    return result;
  }), result);
  await withOpaqueRefScope(async () => { assert.notEqual((await opaqueRefDigest(file, face(), acquire)).after, null); });
  assert.equal(acquired, 2, 'future operation performs a new acquisition');
});

test('outside an operation every opaque invocation performs actual acquisition', async () => {
  let count = 0;
  for (let index = 0; index < 2; index++) await opaqueRefDigest(file, face(), async () => { count++; return material(face()); });
  assert.equal(count, 2);
});

test('concurrent same-face readers acquire once but no joiner receives the first Stat object', async () => {
  let acquired = 0;
  const gate = deferred(), after = face();
  await withOpaqueRefScope(async () => {
    const acquire = async () => { acquired++; await gate.promise; return { bytes: raw.length, sha256, after }; };
    const first = opaqueRefDigest(file, face(), acquire), rest = Array.from({ length: 7 }, () => opaqueRefDigest(file, face(), acquire));
    gate.resolve(); assert.equal((await first).after, after);
    for (const value of await Promise.all(rest)) assert.equal(value.after, null);
  });
  assert.equal(acquired, 1);
});

for (const field of fields) test(`hit ${field} drift poisons owner even if the caller catches it`, async () => {
  let expected;
  await assert.rejects(withOpaqueRefScope(async () => {
    await opaqueRefDigest(file, face(), async () => material(face()));
    const changed = face(); changed[field] += 1n;
    try { await opaqueRefDigest(file, changed, async () => { throw new Error('must not reacquire changed identity'); }); }
    catch (error) { expected = error; }
    return false;
  }), error => error === expected && error.code === 'OPAQUE_REF_SCOPE_CHANGED');
});

test('all complete BigInt face fields compare exactly without decimal/Number loss', () => {
  const large = face(); large.ino = 2n ** 63n;
  assert(sameOpaqueRefFace(large, { ...large }));
  for (const field of fields) {
    assert.equal(sameOpaqueRefFace(large, { ...large, [field]: large[field] + 1n }), false);
    assert.equal(sameOpaqueRefFace({ ...large, [field]: String(large[field]) }, { ...large, [field]: String(large[field]) }), false);
  }
  assert.equal(sameOpaqueRefFace(null, null), false);
});

test('initial acquisition must verify full after before publishing any hit digest', async () => {
  const gate = deferred(); let firstError, hitError;
  await assert.rejects(withOpaqueRefScope(async () => {
    const before = face(), after = { ...before, ctimeNs: before.ctimeNs + 1n };
    const first = opaqueRefDigest(file, before, async () => { await gate.promise; return { bytes: raw.length, sha256, after }; });
    const hit = opaqueRefDigest(file, face(), async () => { throw new Error('joiner must not acquire'); });
    gate.resolve();
    await first.catch(error => { firstError = error; }); await hit.catch(error => { hitError = error; });
    assert.equal(firstError, hitError); return false;
  }), error => error === firstError);
});

test('initial acquisition forbids raw/value/extra fields and getters without executing them', async () => {
  for (const make of [() => ({ ...material(face()), raw }), () => ({ ...material(face()), value: () => {} }),
    () => ({ ...material(face()), extra: true }), () => ({ bytes: raw.length, after: face(), get sha256() { throw new Error('getter must not run'); } })]) {
    await assert.rejects(withOpaqueRefScope(() => opaqueRefDigest(file, face(), async () => make())),
      error => error.code === 'OPAQUE_REF_SCOPE_CHANGED');
  }
});

test('initial bytes/hash shape and complete BigInt size binding are never defaulted', async () => {
  for (const bad of [{ bytes: raw.length + 1, sha256 }, { bytes: -1, sha256 }, { bytes: raw.length, sha256: 'bad' }])
    await assert.rejects(withOpaqueRefScope(() => opaqueRefDigest(file, face(), async () => ({ ...bad, after: face() }))),
      { code: 'OPAQUE_REF_SCOPE_CHANGED' });
  for (const bad of [{ ...face(), ino: 23 }, { ...face(), nlink: 2n }, { ...face(), size: 2n ** 63n }]) {
    let acquired = false;
    await assert.rejects(withOpaqueRefScope(() => opaqueRefDigest(file, bad, async () => { acquired = true; return material(face()); })),
      { code: 'OPAQUE_REF_SCOPE_CHANGED' });
    assert.equal(acquired, false);
  }
});

test('callback acquisition errors are exact and caught nested failure cannot become a false/pass result', async () => {
  const expected = new Error('original opaque read failure');
  await assert.rejects(withOpaqueRefScope(async () => {
    await withOpaqueRefScope(() => opaqueRefDigest(file, face(), async () => { throw expected; })).catch(() => {});
    return false;
  }), error => error === expected);
});

test('poison does not replace original lowest-input-index error or skip fixed scheduled work', async () => {
  const low = new Error('original lower-index error'), high = new Error('original high-index error completes first');
  const releaseLow = deferred(), othersDone = deferred();
  const items = Array.from({ length: 19 }, (_, index) => index), started = [], finished = [];
  const pending = withOpaqueRefScope(() => proofReadWindow(items, async index => {
    try {
      return await observeOpaqueScopeJob(() => opaqueRefDigest(path.join(os.tmpdir(), `neutral-opaque-${index}.bin`), face(), async () => {
        started.push(index);
        if (index === 2) { await releaseLow.promise; throw low; }
        if (index === 7) throw high;
        return material(face());
      }));
    } finally {
      finished.push(index);
      if (finished.length === 18) othersDone.resolve();
    }
  })).catch(error => error);
  await othersDone.promise;
  assert.equal(started.length, 19, 'first-completion failure cannot short-circuit later original acquisitions');
  assert.equal(finished.length, 18, 'all other real callback promises complete while lowest failure is delayed');
  releaseLow.resolve(); assert.equal(await pending, low);
  assert.equal(finished.length, 19);
});

test('caught failure permits remaining actual reads but owner still refuses its result', async () => {
  const expected = new Error('original caught failure'); let laterAcquired = 0;
  await assert.rejects(withOpaqueRefScope(async () => {
    await opaqueRefDigest(file, face(), async () => { throw expected; }).catch(() => {});
    const result = await opaqueRefDigest(path.join(os.tmpdir(), 'neutral-after-poison.bin'), face(), async () => {
      laterAcquired++; return material(face());
    });
    assert.equal(result.sha256, sha256); return false;
  }), error => error === expected);
  assert.equal(laterAcquired, 1, 'the original later callback executes rather than a cached failure response');
});

test('failed same-file entry is not deleted or retried within the poisoned operation', async () => {
  const expected = new Error('original first same-file acquisition failure'); let acquired = 0;
  await assert.rejects(withOpaqueRefScope(async () => {
    await opaqueRefDigest(file, face(), async () => { acquired++; throw expected; }).catch(() => {});
    await assert.rejects(opaqueRefDigest(file, face(), async () => { acquired++; return material(face()); }), error => error === expected);
    return false;
  }), error => error === expected);
  assert.equal(acquired, 1);
});

test('whole-reader observation poisons on a post-digest current-after/pin/seen rejection', async () => {
  const expected = new Error('caller actual after or original pin/seen changed');
  await assert.rejects(withOpaqueRefScope(async () => {
    await observeOpaqueScopeJob(async () => {
      await opaqueRefDigest(file, face(), async () => material(face()));
      throw expected;
    }).catch(() => {});
    return false;
  }), error => error === expected);
});

test('explicit failure marking retains a caller error even when it is caught', async () => {
  const expected = new Error('original caller current gate failed');
  await assert.rejects(withOpaqueRefScope(async () => { markOpaqueScopeFailed(expected); return false; }), error => error === expected);
  markOpaqueScopeFailed(expected); // No scope can retain a cross-operation failure.
  assert.equal(await withOpaqueRefScope(() => true), true);
});

test('owner failure waits for all already-started acquisitions to settle', async () => {
  const gate = deferred(), began = deferred(), expected = new Error('original owner failure');
  let finished = false, settled = false;
  const pending = withOpaqueRefScope(async () => {
    void opaqueRefDigest(file, face(), async () => { began.resolve(); await gate.promise; finished = true; return material(face()); }).catch(() => {});
    await began.promise; throw expected;
  }).catch(error => { settled = true; return error; });
  await began.promise; await turn(); assert.equal(settled, false); assert.equal(finished, false);
  gate.resolve(); assert.equal(await pending, expected); assert.equal(finished, true);
});

test('unawaited whole-reader job finishing after close begins rejects and owner drains it', async () => {
  const gate = deferred(), began = deferred(); let settled = false;
  const pending = withOpaqueRefScope(async () => {
    void observeOpaqueScopeJob(async () => { began.resolve(); await gate.promise; return false; }).catch(() => {});
    await began.promise; return false;
  }).catch(error => { settled = true; return error; });
  await began.promise; await turn(); assert.equal(settled, false);
  gate.resolve(); assert.equal((await pending).code, 'OPAQUE_REF_SCOPE_CHANGED');
});

test('captured old ALS context cannot start an acquisition after owner closed', async () => {
  const schedule = deferred(); let late, acquired = false;
  await withOpaqueRefScope(async () => {
    late = schedule.promise.then(() => opaqueRefDigest(file, face(), async () => { acquired = true; return material(face()); }));
  });
  schedule.resolve(); await assert.rejects(late, { code: 'OPAQUE_REF_SCOPE_CHANGED' }); assert.equal(acquired, false);
});

test('consumer mutation of returned digest or first Stat cannot poison retained digest/face facts', async () => {
  await withOpaqueRefScope(async () => {
    const after = face(), first = await opaqueRefDigest(file, face(), async () => ({ bytes: raw.length, sha256, after }));
    first.bytes = 0; first.sha256 = 'bad'; after.ino += 1n;
    const hit = await opaqueRefDigest(file, face(), async () => { throw new Error('must not acquire'); });
    assert.deepEqual(hit, { bytes: raw.length, sha256, after: null });
  });
});

test('owner retains the original explicit callback exception rather than a later closing error', async () => {
  const original = new Error('owner priority'), gate = deferred();
  const pending = withOpaqueRefScope(async () => {
    void opaqueRefDigest(file, face(), async () => { await gate.promise; return material(face()); }).catch(() => {});
    throw original;
  });
  gate.resolve(); await assert.rejects(pending, error => error === original);
});

test('actual FS reader keeps fresh caller paths/before/after and independently rereads every role seen at end', async t => {
  const parent = path.resolve(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, 'ap-opaque-ref-'));
  t.after(async () => {
    assert.equal(path.dirname(root), parent); assert.match(path.basename(root), /^ap-opaque-ref-/);
    const stat = await fs.lstat(root); assert(stat.isDirectory() && !stat.isSymbolicLink());
    await fs.rm(root, { recursive: true });
  });
  const target = path.join(root, 'neutral.bin'); await fs.writeFile(target, raw);
  let initialBytes = 0, freshStats = 0, originalEndBytes = 0;
  async function roleReader(seen) {
    return observeOpaqueScopeJob(async () => {
      assert.equal(await fs.realpath(target), target); // Reader-owned current path operation.
      const before = await fs.lstat(target, { bigint: true }); freshStats++;
      assert(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n);
      const result = await opaqueRefDigest(target, before, async () => {
        const bytes = await fs.readFile(target); initialBytes++;
        const after = await fs.lstat(target, { bigint: true }); freshStats++;
        return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), after };
      });
      const after = result.after ?? await fs.lstat(target, { bigint: true });
      if (!result.after) freshStats++;
      assert(sameOpaqueRefFace(before, after)); assert.equal(result.sha256, sha256);
      const ref = { file: target, bytes: result.bytes, sha256: result.sha256 }; seen.push(ref); return ref;
    });
  }
  await withOpaqueRefScope(async () => {
    const firstSeen = [], secondSeen = [];
    await roleReader(firstSeen);
    await withOpaqueRefScope(() => roleReader(secondSeen));
    for (const seen of [firstSeen, secondSeen]) {
      for (const ref of seen) {
        const bytes = await fs.readFile(ref.file); originalEndBytes++;
        assert.equal(createHash('sha256').update(bytes).digest('hex'), ref.sha256);
      }
    }
  });
  assert.equal(initialBytes, 1); assert.equal(freshStats, 4); assert.equal(originalEndBytes, 2);
  assert.equal(await withOpaqueRefScope(() => roleReader([])).then(ref => ref.sha256), sha256);
  assert.equal(initialBytes, 2, 'no retained fact crosses into a new operation');
});
