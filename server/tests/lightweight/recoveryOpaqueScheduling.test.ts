// Real source fragments and the original scheduler, with neutral opaque readers only.
// No typed replay, task data, scientific decoding, provider, control or native process.
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL('../../../tools/lightweight/blind/', import.meta.url));
const files = ['noAuthorTransportContinuation.mjs', 'unclaimedTransportContinuation.mjs',
  'pausedReservedTransportContinuation.mjs', 'reservedUnstartedContinuation.mjs'];
const sources = new Map(await Promise.all(files.map(async file => [file, (await fs.readFile(path.join(blindRoot, file), 'utf8')).replace(/\r\n/g, '\n')] as const)));
type Pin = { file?: string; sha256: string; bytes?: number };
type Row = { ref: Pin & { file: string; bytes: number }; value: () => never };
type Scope = Record<string, unknown>;
type Scheduler = (items: unknown[], read: (item: unknown, index: number) => Promise<unknown>) => Promise<unknown[]>;
const { proofReadWindow } = await import(pathToFileURL(path.join(blindRoot, 'proofReadWindow.mjs')).href) as { proofReadWindow: Scheduler };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...source: string[]) => (...values: unknown[]) => Promise<void>;
const need = (value: unknown, why: string) => { if (!value) throw new Error(why); };
const hash = 'd'.repeat(64), changed = 'a'.repeat(64);
const packetRoot = path.resolve('neutral-opaque-packet'), callRoot = path.resolve('neutral-engine-call');

const compactPacketOld = String.raw`for (const [name, pin] of Object.entries(manifest.files)) { need(!name.includes('\\') && name.split('/').every(v => v && v !== '.' && v !== '..'), 'Unsafe packet entry.'); const row = await r.read(path.join(packetRoot, ...name.split('/'))); need(row.ref.sha256 === pin.sha256 && (pin.bytes === undefined || pin.bytes === row.ref.bytes), 'Original opaque packet changed.'); }`;
const reservedPacketOld = String.raw`for (const [name, pin] of Object.entries(manifest.files)) {
    need(!name.includes("\\") && name.split("/").every(part => part && part !== "." && part !== ".."), "Unsafe packet entry.");
    const file = path.join(packetRoot, ...name.split("/")); need(within(packetRoot, file), "Packet escapes root.");
    const row = await r.read(file); need(row.ref.sha256 === pin.sha256 && (pin.bytes === undefined || pin.bytes === row.ref.bytes), "Original opaque packet bytes changed.");
  }`;
const callOld = String.raw`for (const name of callNames.filter(v => v !== 'meta.json')) { const row = await r.read(path.join(callRoot, name)); if (name === 'request.md') need(row.ref.sha256 === identity.prompt.sha256, 'Engine request differs.'); }`;
const ledgerOld = 'for (const name of workerNames) ledger.push((await r.read(path.join(root, name), name === beforeName ? evidenceRefs.workerBeforeRef : null)).ref);';
// M59 changes only the explicit opaque acquisition port. Every old callback
// guard remains byte-for-byte, and every scheduler invocation remains observable.
const opaqueOriginal = (source: string) => source.replaceAll('r.read(', 'r.readOpaque(');

function fragment(file: string, start: string, end = '});') {
  const source = sources.get(file)!;
  const at = source.indexOf(start);
  assert.notEqual(at, -1, `${file}: actual list scheduling is present`);
  assert.equal(source.indexOf(start, at + start.length), -1, `${file}: one exact list statement`);
  const stop = source.indexOf(end, at);
  assert.notEqual(stop, -1, `${file}: statement terminator`);
  return source.slice(at, stop + end.length);
}
const packet = (file: string) => fragment(file, 'await proofReadWindow(Object.entries(manifest.files), async ([name, pin]) => {');
const calls = (file: string) => fragment(file, "await proofReadWindow(callNames.filter(v => v !== 'meta.json'), async name => {");
const failures = (file: string) => file === files[3]
  ? fragment(file, 'await proofReadWindow(evidenceRefs.historicalFailureRefs, async ref => {')
  : fragment(file, 'await proofReadWindow(refs.historicalFailureRefs, async pin => {');
const ledgerFragment = () => fragment(files[3], 'ledger.push(...await proofReadWindow(workerNames, async name => ', '));');
async function execute(statement: string, scope: Scope) {
  const keys = Object.keys(scope);
  await new AsyncFunction('proofReadWindow', 'path', 'need', ...keys, statement)(proofReadWindow, path, need, ...keys.map(key => scope[key]));
}

function neutralReader(options: { row?: (file: string, pin: Pin | null) => Partial<Row['ref']>; fail?: (file: string) => Error | null;
  delay?: (file: string) => number } = {}) {
  const observed: { file: string; pin: Pin | null }[] = [];
  let active = 0, maxActive = 0, finished = 0;
  return {
    observed,
    get active() { return active; }, get maxActive() { return maxActive; }, get finished() { return finished; },
    async read(file: string, pin: Pin | null = null): Promise<Row> {
      observed.push({ file, pin }); active++; maxActive = Math.max(maxActive, active);
      try {
        await new Promise(resolve => setTimeout(resolve, options.delay?.(file) ?? 1));
        const error = options.fail?.(file); if (error) throw error;
        return { ref: { file, bytes: 7, sha256: hash, ...options.row?.(file, pin) },
          value: () => { throw new Error('Opaque fragment must never decode a scientific body.'); } };
      } finally { active--; finished++; }
    },
    async readOpaque(file: string, pin: Pin | null = null): Promise<Row> {
      return this.read(file, pin);
    },
  };
}
const within = (root: string, target: string) => { const relative = path.relative(root, target); return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
function manifest(count = 19) { return { files: Object.fromEntries(Array.from({ length: count }, (_, i) => [`parts/opaque-${String(i).padStart(2, '0')}.txt`, { sha256: hash, bytes: 7 }])) }; }

for (const file of files) {
  test(`${file}: only declared list shells change; original callback guards remain`, () => {
    const old = file === files[3] ? reservedPacketOld : compactPacketOld;
    assert.equal(packet(file), opaqueOriginal(old.replace('for (const [name, pin] of Object.entries(manifest.files))', 'await proofReadWindow(Object.entries(manifest.files), async ([name, pin]) =>').replace(/\}$/, '});')));
    assert.equal(failures(file), file === files[3]
      ? 'await proofReadWindow(evidenceRefs.historicalFailureRefs, async ref => { await r.readOpaque(ref.file, ref); });'
      : 'await proofReadWindow(refs.historicalFailureRefs, async pin => { await r.readOpaque(pin.file, pin); });');
    if (file !== files[3]) assert.equal(calls(file), opaqueOriginal(callOld.replace("for (const name of callNames.filter(v => v !== 'meta.json'))", "await proofReadWindow(callNames.filter(v => v !== 'meta.json'), async name =>").replace(/\}$/, '});')));
    const tree = ts.createSourceFile(file, sources.get(file)!, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    let selected = 0;
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.getText(tree) === 'proofReadWindow'
        && /^(?:Object\.entries\(manifest\.files\)|(?:refs|evidenceRefs)\.historicalFailureRefs|callNames\.filter|workerNames$)/.test(node.arguments[0]?.getText(tree) ?? '')) {
        selected++;
        for (let parent = node.parent; parent; parent = parent.parent) {
          assert.ok(!(ts.isCallExpression(parent) && parent.expression.getText(tree) === 'proofReadWindow'), 'No inner eight-way list inside an outer eight-way callback.');
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree); assert.equal(selected, 3, 'Exactly the three independently admitted lists in each family.');
  });

  test(`${file}: packet list reads every complete item once, ordered inputs and cap eight`, async () => {
    const r = neutralReader(), m = manifest();
    await execute(packet(file), { r, manifest: m, packetRoot, within });
    assert.equal(r.maxActive, 8); assert.equal(r.active, 0); assert.equal(r.finished, 19);
    assert.deepEqual(r.observed.map(row => row.file), Object.keys(m.files).map(name => path.join(packetRoot, ...name.split('/'))));
    assert.ok(r.observed.every(row => row.pin === null));
  });

  test(`${file}: unsafe packet names remain rejected before their individual read`, async () => {
    for (const name of ['bad\\name', 'a//b', './a', '../a', '/absolute']) {
      const r = neutralReader();
      await assert.rejects(execute(packet(file), { r, manifest: { files: { [name]: { sha256: hash, bytes: 7 } } }, packetRoot, within }), /Unsafe packet entry/);
      assert.equal(r.observed.length, 0); assert.equal(r.active, 0);
    }
  });

  test(`${file}: expected SHA and optional byte checks are still real assertions`, async () => {
    for (const pin of [{ sha256: changed, bytes: 7 }, { sha256: hash, bytes: 8 }]) {
      const r = neutralReader();
      await assert.rejects(execute(packet(file), { r, manifest: { files: { 'opaque.txt': pin } }, packetRoot, within }), /Original opaque packet(?: bytes)? changed/);
      assert.equal(r.finished, 1);
    }
    const r = neutralReader();
    await execute(packet(file), { r, manifest: { files: { 'opaque.txt': { sha256: hash } } }, packetRoot, within });
    assert.equal(r.finished, 1, 'The existing optional bytes rule is not made mandatory.');
  });

  test(`${file}: failure is lowest input index and all original jobs drain`, async () => {
    const low = new Error('low-index'), high = new Error('earlier-completion');
    const r = neutralReader({ delay: file => file.includes('-02.') ? 6 : 0,
      fail: file => file.includes('-02.') ? low : file.includes('-07.') ? high : null });
    await assert.rejects(execute(packet(file), { r, manifest: manifest(), packetRoot, within }), error => error === low);
    assert.equal(r.observed.length, 19); assert.equal(r.finished, 19); assert.equal(r.active, 0); assert.ok(r.maxActive <= 8);
  });

  test(`${file}: historical failures keep the exact original pins, are opaque and not memoized`, async () => {
    const historicalFailureRefs = Array.from({ length: 19 }, (_, i) => ({ file: path.resolve(`neutral-failure-${i}.json`), sha256: hash, bytes: 7 }));
    const r = neutralReader(), scope = { r, refs: { historicalFailureRefs }, evidenceRefs: { historicalFailureRefs } };
    await execute(failures(file), scope);
    assert.equal(r.maxActive, 8); assert.equal(r.active, 0); assert.equal(r.finished, 19);
    historicalFailureRefs.forEach((pin, i) => { assert.equal(r.observed[i].pin, pin); assert.equal(r.observed[i].file, pin.file); });
    await execute(failures(file), scope);
    assert.equal(r.finished, 38, 'A later window genuinely calls the raw reader again.');
  });

  test(`${file}: expected historical pin rejection drains the entire list`, async () => {
    const historicalFailureRefs = Array.from({ length: 19 }, (_, i) => ({ file: path.resolve(`neutral-failure-${i}.json`), sha256: hash, bytes: 7 }));
    const low = new Error('Pinned evidence changed.'), high = new Error('later-index failure');
    const r = neutralReader({ delay: file => file.endsWith('-2.json') ? 6 : 0,
      fail: file => file.endsWith('-2.json') ? low : file.endsWith('-7.json') ? high : null });
    await assert.rejects(execute(failures(file), { r, refs: { historicalFailureRefs }, evidenceRefs: { historicalFailureRefs } }), error => error === low);
    assert.equal(r.finished, 19); assert.equal(r.active, 0); assert.ok(r.maxActive <= 8);
  });
}

for (const file of files.slice(0, 3)) {
  test(`${file}: non-meta list retains request SHA guard and never consumes meta`, async () => {
    const callNames = ['meta.json', 'request.md', ...Array.from({ length: 17 }, (_, i) => `opaque-${i}.txt`)];
    const r = neutralReader();
    await execute(calls(file), { r, callNames, callRoot, identity: { prompt: { sha256: hash } } });
    assert.deepEqual(r.observed.map(row => path.basename(row.file)), callNames.filter(name => name !== 'meta.json'));
    assert.equal(r.maxActive, 8); assert.equal(r.finished, 18); assert.equal(r.active, 0);
    const bad = neutralReader({ row: file => path.basename(file) === 'request.md' ? { sha256: changed } : {} });
    await assert.rejects(execute(calls(file), { r: bad, callNames, callRoot, identity: { prompt: { sha256: hash } } }), /Engine request differs/);
    assert.equal(bad.finished, 18); assert.equal(bad.active, 0);
  });
}

test('reserved first worker ledger keeps original read body, ordered refs and exact before pin', async () => {
  assert.equal(ledgerFragment(), opaqueOriginal(ledgerOld.replace('for (const name of workerNames) ledger.push(', 'ledger.push(...await proofReadWindow(workerNames, async name => ').replace(/\.ref\);$/, '.ref));')));
  const workerNames = Array.from({ length: 19 }, (_, i) => `${String(i + 1).padStart(6, '0')}-before.json`), beforeName = workerNames[18];
  const root = path.resolve('neutral-worker'), workerBeforeRef = { file: path.join(root, beforeName), bytes: 7, sha256: hash }, ledger: Row['ref'][] = [];
  const r = neutralReader({ delay: file => path.basename(file).startsWith('000001') ? 5 : 0 });
  await execute(ledgerFragment(), { r, root, workerNames, beforeName, evidenceRefs: { workerBeforeRef }, ledger });
  assert.equal(r.maxActive, 8); assert.equal(r.active, 0); assert.equal(r.finished, 19);
  assert.deepEqual(ledger.map(ref => path.basename(ref.file)), workerNames, 'Results preserve original input order, not completion order.');
  assert.equal(r.observed[18].pin, workerBeforeRef); assert.ok(r.observed.slice(0, 18).every(row => row.pin === null));
});

test('reserved first worker ledger drains all jobs and returns lowest-index failure without partial ledger', async () => {
  const workerNames = Array.from({ length: 19 }, (_, i) => `${String(i + 1).padStart(6, '0')}-before.json`), root = path.resolve('neutral-worker');
  const low = new Error('earliest input'), high = new Error('fast later failure'), ledger: Row['ref'][] = [];
  const r = neutralReader({ delay: file => path.basename(file).startsWith('000003') ? 6 : 0,
    fail: file => path.basename(file).startsWith('000003') ? low : path.basename(file).startsWith('000008') ? high : null });
  await assert.rejects(execute(ledgerFragment(), { r, root, workerNames, beforeName: workerNames[18], evidenceRefs: { workerBeforeRef: {} }, ledger }), error => error === low);
  assert.equal(r.finished, 19); assert.equal(r.active, 0); assert.ok(r.maxActive <= 8); assert.deepEqual(ledger, []);
});

test('reserved second ordinal pass retains independent fresh read and original semantic assertions', () => {
  const source = sources.get(files[3])!, at = source.indexOf('  for (let ordinal = 1; ordinal <= lastOrdinal; ordinal++) {'), stop = source.indexOf('\n  need(workerNames.filter', at);
  assert.notEqual(at, -1); assert.notEqual(stop, -1);
  const second = source.slice(at, stop);
  assert.ok(second.includes('before = (await r.read(path.join(root, `${id}-before.json`))).value();'));
  assert.ok(second.includes('const after = (await r.read(path.join(root, `${id}-after.json`))).value();'));
  assert.ok(!second.includes('proofReadWindow') && !second.includes('ledger['), 'No second-pass reuse of first-pass bytes or parsed values.');
  for (const message of ['Worker ledger epoch/guard identity changed.', 'First worker begin must have its original completed after-entry.',
    'First previous-epoch snapshot requires the original beginEpoch after-result for this worker epoch.',
    "Last ledger row must be this reservation's prepare-only attempt without after-entry.", 'Earlier worker operation is unsettled.', 'Cancelled request entered an author earlier.']) assert.ok(second.includes(message));
});
