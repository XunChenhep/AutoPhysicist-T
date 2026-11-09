// Source-integrated neutral lifecycle regression. No task, HTTP or model I/O.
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

const roles = ['unclaimedTransportContinuation', 'noAuthorTransportContinuation', 'pausedReservedTransportContinuation', 'reservedUnstartedContinuation'];
const factories = new Map();
for (const role of roles) {
  const source = await fs.readFile(new URL(`../../lightweight/blind/${role}.mjs`, import.meta.url), 'utf8');
  const from = source.indexOf('function reader() {'), to = source.indexOf('\nasync function names(', from);
  assert.ok(from >= 0 && to > from, `${role} exact reader source must be available`);
  const body = source.slice(from, to);
  // Execute the actual reader body with private neutral ports, not a rewritten
  // reader or imported protocol entry. Every byte read uses the real primitive.
  const build = Function('fs', 'path', 'need', 'samePath', 'readRegular', 'sha256', 'refValid', 'exact', 'digest', 'equal', 'json', 'proofReadWindow', 'plainPathWindow', 'markOpaqueScopeFailed',
    `${body}; return reader;`);
  factories.set(role, { source, body, build });
}
const need = (value, why) => { if (!value) throw new Error(why); };
const internalExact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && equal(Object.keys(value).sort(), [...keys].sort());
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const refValid = value => internalExact(value, ['file', 'bytes', 'sha256']) && path.isAbsolute(value.file ?? '')
  && Number.isSafeInteger(value.bytes) && value.bytes > 0 && digest(value.sha256);
const json = raw => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw).replace(/^\uFEFF/, ''));

async function neutralFiles(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'reader-lifecycle-neutral-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const first = path.join(root, 'opaque-a.bin'), second = path.join(root, 'opaque-b.bin');
  await fs.writeFile(first, 'opaque-one'); await fs.writeFile(second, 'opaque-two');
  return { root, first, second };
}
function actualReader(role, { failPathEnd = false } = {}) {
  const work = { windows: [], byteReads: [] };
  const acquire = async file => { work.byteReads.push(file); return readRegular(file); };
  const makePaths = options => {
    const counters = { checks: 0, ends: 0, canonical: {} }, original = plainPathWindow({ ...options, work: counters.canonical });
    work.windows.push(counters);
    return {
      check: file => { counters.checks++; return original.check(file); },
      end: async () => {
        counters.ends++; await original.end();
        if (failPathEnd) throw new Error('neutral original path fence refused');
      },
    };
  };
  const factory = factories.get(role).build(fs, path, need, samePath, acquire, sha256, refValid, internalExact, digest, equal, json, proofReadWindow, makePaths, markOpaqueScopeFailed);
  return { reader: factory(), work };
}

test('actual four reader sources retain the original full byte fence and reader lifetime', () => {
  for (const [role, { source, body }] of factories) {
    assert.match(body, /let paths = plainPathWindow\(\{ need, samePath \}\);/);
    assert.match(body, /await proofReadWindow\(\[\.\.\.seen\.values\(\)\], (v|fact) => read\(\1\.file, \{ file: \1\.file, bytes: \1\.bytes, sha256: \1\.sha256 \}(?:, true)?\)\);/);
    assert.match(body, /await paths\.end\(\);[\s\S]*paths = plainPathWindow\(\{ need, samePath \}\);/);
    if (role !== 'reservedUnstartedContinuation') assert.match(source, /await r\.end\(\); need\(equal\(await relayClean\(\),/);
  }
});

for (const role of roles) {
  test(`${role}: true end then relay-style read then repeated true end stays fresh`, async t => {
    const { first } = await neutralFiles(t), { reader, work } = actualReader(role);
    const pin = (await reader.read(first)).ref;
    await reader.end();
    assert.equal(work.windows.length, 2);
    assert.equal((await reader.read(first, pin)).ref.sha256, pin.sha256);
    await reader.end(); await reader.end();
    assert.equal(work.byteReads.length, 5); // initial + three real ends + post-end read
    assert.equal(work.windows.length, 4);
    assert.deepEqual(work.windows.map(row => row.ends), [1, 1, 1, 0]);
    for (const row of work.windows.slice(0, 3)) {
      assert.ok(row.canonical.canonicalReads > 0, 'each generation resolves actual paths afresh');
      assert.ok(row.canonical.endCanonicalReads > 0, 'each true end rechecks actual canonical paths');
    }
  });

  test(`${role}: a new post-end file does not discard earlier byte pins`, async t => {
    const { first, second } = await neutralFiles(t), { reader, work } = actualReader(role);
    await reader.read(first); await reader.end(); await reader.read(second); await reader.end();
    assert.deepEqual(work.byteReads.slice(0, 3), [first, first, second]);
    assert.deepEqual(work.byteReads.slice(3).sort(), [first, second].sort());
    assert.equal(work.windows.length, 3);
  });

  test(`${role}: late changed bytes after a successful fence are refused`, async t => {
    const { first } = await neutralFiles(t), { reader, work } = actualReader(role);
    await reader.read(first); await reader.end(); await fs.writeFile(first, 'opaque-NEW');
    await assert.rejects(reader.read(first), /Evidence (?:drift in|changed in this) proof window/);
    await assert.rejects(reader.end(), /Pinned (?:original )?evidence changed/);
    assert.equal(work.windows.length, 2, 'a failed byte fence never creates a fresh generation');
  });

  test(`${role}: same-byte leaf replacement after a successful fence is refused`, async t => {
    const { first } = await neutralFiles(t), { reader } = actualReader(role);
    const raw = await fs.readFile(first); await reader.read(first); await reader.end();
    await fs.rename(first, first + '.original'); await fs.writeFile(first, raw);
    await assert.rejects(reader.read(first), /Evidence (?:drift in|changed in this) proof window/);
  });

  test(`${role}: a failed genuine path end cannot reset the sealed original window`, async t => {
    const { first } = await neutralFiles(t), { reader, work } = actualReader(role, { failPathEnd: true });
    await reader.read(first);
    await assert.rejects(reader.end(), /neutral original path fence refused/);
    assert.equal(work.byteReads.length, 2, 'original full byte fence really ran');
    assert.equal(work.windows[0].ends, 1);
    assert.ok(work.windows[0].canonical.endCanonicalReads > 0, 'original real path end really ran');
    assert.equal(work.windows.length, 1, 'no new window was created on rejection');
    await assert.rejects(reader.read(first), /closing or closed/);
    await assert.rejects(reader.end(), /closing or closed/);
    assert.equal(work.windows.length, 1);
  });

  test(`${role}: original empty-pin policy remains unchanged`, async t => {
    const { first } = await neutralFiles(t); await fs.writeFile(first, Buffer.alloc(0));
    const { reader, work } = actualReader(role);
    assert.equal((await reader.read(first)).ref.bytes, 0);
    if (role === 'reservedUnstartedContinuation') {
      await assert.rejects(reader.end(), /Pinned original evidence changed/);
      assert.equal(work.windows.length, 1);
    } else {
      await reader.end(); assert.equal((await reader.read(first)).ref.bytes, 0); await reader.end();
      assert.equal(work.byteReads.length, 4);
    }
  });
}
