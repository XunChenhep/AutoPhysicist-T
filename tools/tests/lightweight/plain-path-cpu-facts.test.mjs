// Representation/derived-path tests only. Actual helper bodies and neutral
// files are used; no qualification, task, provider or scientific I/O occurs.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import test from "node:test";
import { plainPathWindow } from "../../lightweight/blind/plainPathWindow.mjs";
import { proofReadWindow } from "../../lightweight/blind/proofReadWindow.mjs";

const fields = ["dev", "ino", "mode", "nlink", "size", "birthtimeNs", "mtimeNs", "ctimeNs"];
const need = (ok, why) => { if (!ok) throw new Error(why); };
const samePath = (a, b) => process.platform === "win32"
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b);
const source = await fs.readFile(new URL("../../lightweight/blind/plainPathWindow.mjs", import.meta.url), "utf8");
const from = source.indexOf("const face =");
assert(from >= 0);
assert.equal(source.match(/export function plainPathWindow\(/g)?.length, 1);
// Remove only the ESM export keyword. All functions, scheduler, guards and
// fresh end are the current actual source, not a replacement implementation.
const actualBody = source.slice(from).replace("export function plainPathWindow(", "function plainPathWindow(");
const construct = Function("fs", "path", "isDeepStrictEqual", "proofReadWindow",
  `${actualBody}; return { face, directoryIdentity, sameObservation, plainPathWindow };`);
const actual = construct(fs, path, isDeepStrictEqual, proofReadWindow);
const oldFace = value => Object.fromEntries(fields.map(key => [key, String(value[key])]));
const oldObservation = (value, directory) => ({ face: oldFace(value), directory });

async function fixture(t, count = 2) {
  const parent = path.resolve(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, "ap-cpu-facts-"));
  t.after(async () => {
    assert.equal(path.dirname(root), parent); assert.match(path.basename(root), /^ap-cpu-facts-/);
    const stat = await fs.lstat(root); assert(stat.isDirectory() && !stat.isSymbolicLink());
    await fs.rm(root, { recursive: true });
  });
  const directory = path.join(root, "evidence"); await fs.mkdir(directory);
  const files = Array.from({ length: count }, (_, index) => path.join(directory, `opaque-${index}.bin`));
  for (const file of files) await fs.writeFile(file, "neutral opaque bytes");
  return { root, directory, files };
}
function plannedWindow(work = {}) {
  let directoryCalls = 0;
  const original = path.dirname.bind(path);
  const syntaxPort = Object.create(path);
  syntaxPort.dirname = file => { directoryCalls++; return original(file); };
  const module = construct(fs, syntaxPort, isDeepStrictEqual, proofReadWindow);
  return { window: module.plainPathWindow({ need, samePath, work }), work, directoryCalls: () => directoryCalls };
}

test("actual private face retains exactly the eight real BigInt primitives", async t => {
  const f = await fixture(t, 1), stat = await fs.lstat(f.files[0], { bigint: true });
  const observed = actual.face(stat);
  assert.deepEqual(Object.keys(observed), fields);
  for (const key of fields) { assert.equal(typeof observed[key], "bigint"); assert.equal(observed[key], stat[key]); }
  assert.deepEqual(actual.directoryIdentity(observed), { dev: stat.dev, ino: stat.ino, mode: stat.mode, birthtimeNs: stat.birthtimeNs });
});

test("actual source equality is equivalent to old string equality for every real-field change", async t => {
  const f = await fixture(t, 1), stat = await fs.lstat(f.files[0], { bigint: true });
  for (const directory of [false, true]) {
    const baseline = { face: actual.face(stat), directory };
    assert.equal(actual.sameObservation(baseline, { face: actual.face(stat), directory }), true);
    for (const key of fields) for (const step of [-1n, 1n]) {
      const changed = { ...stat, [key]: stat[key] + step };
      const old = isDeepStrictEqual(oldObservation(stat, directory), oldObservation(changed, directory));
      assert.equal(actual.sameObservation(baseline, { face: actual.face(changed), directory }), old, `${key} ${step}`);
      assert.equal(old, false);
    }
    assert.equal(actual.sameObservation(baseline, { face: actual.face(stat), directory: !directory }), false);
  }
});

test("private comparisons preserve BigInt precision beyond the Number range", async t => {
  const f = await fixture(t, 1), stat = await fs.lstat(f.files[0], { bigint: true });
  for (const key of fields) {
    const a = { ...stat, [key]: 2n ** 100n }, b = { ...a, [key]: a[key] + 1n };
    assert.equal(actual.face(a)[key], 2n ** 100n);
    assert.equal(actual.sameObservation({ face: actual.face(a), directory: false }, { face: actual.face(b), directory: false }), false);
    assert.equal(isDeepStrictEqual(oldObservation(a, false), oldObservation(b, false)), false);
  }
});

test("all eight private face fields are still checked by the actual independent end", async t => {
  const f = await fixture(t, 1), lstat = fs.lstat.bind(fs);
  for (const key of fields) {
    const window = plainPathWindow({ need, samePath });
    await window.check(f.files[0]);
    const mock = t.mock.method(fs, "lstat", async (file, ...args) => {
      const stat = await lstat(file, ...args);
      if (!samePath(file, f.files[0]) || args[0]?.bigint !== true) return stat;
      // Real stat prototype/methods are retained; simulate one changed real
      // metadata field without altering any scientific file or helper source.
      return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { [key]: stat[key] + 1n });
    });
    try { await assert.rejects(window.end(), /identity\/canonicality changed/, key); }
    finally { mock.mock.restore(); }
  }
});

test("BigInt observations never leak through the helper interface or numeric work counters", async t => {
  const f = await fixture(t, 1), work = {}, window = plainPathWindow({ need, samePath, work });
  assert.deepEqual(Object.keys(window).sort(), ["check", "end"]);
  assert.equal(await window.check(f.files[0]), undefined);
  assert.equal(await window.check(f.files[0]), undefined);
  assert.equal(await window.end(), undefined);
  assert.equal(JSON.stringify(window), "{}");
  assert.deepEqual(JSON.parse(JSON.stringify(work)), work);
  assert(Object.values(work).every(value => typeof value === "number"));
});

test("one derived plan is reused without reducing any sequential fresh-stat or end acquisition", async t => {
  const f = await fixture(t, 1), r = plannedWindow(), lstat = fs.lstat.bind(fs);
  let actualStats = 0, leafStats = 0;
  t.mock.method(fs, "lstat", async (file, ...args) => { actualStats++; if (samePath(file, f.files[0])) leafStats++; return lstat(file, ...args); });
  await r.window.check(f.files[0]); const depth = r.directoryCalls(); assert(depth > 0);
  await r.window.check(f.files[0]); await r.window.check(f.files[0]);
  assert.equal(r.directoryCalls(), depth, "path syntax is constructed only once");
  assert.equal(r.work.statRequests, 3 * depth);
  assert.equal(r.work.statChecks, 3 * depth);
  assert.equal(actualStats, 3 * depth); assert.equal(leafStats, 3);
  await r.window.end();
  assert.equal(actualStats, 5 * depth, "end still independently lstats every distinct path twice");
  assert.equal(leafStats, 5); assert.equal(r.work.endCanonicalReads, depth);
});

test("different input spellings share only a plan for the same currently resolved absolute leaf", async t => {
  const f = await fixture(t, 1), r = plannedWindow();
  const alias = `${f.directory}${path.sep}..${path.sep}evidence${path.sep}${path.basename(f.files[0])}`;
  assert.equal(path.resolve(alias), path.resolve(f.files[0]));
  await r.window.check(f.files[0]); const depth = r.directoryCalls();
  await r.window.check(alias);
  assert.equal(r.directoryCalls(), depth); assert.equal(r.work.statRequests, 2 * depth);
  await r.window.end(); assert.equal(r.work.endCanonicalReads, depth);
});

test("different resolved leaves get separate plans and retain their own real leaf sampling", async t => {
  const f = await fixture(t), r = plannedWindow(), lstat = fs.lstat.bind(fs), counts = [0, 0];
  t.mock.method(fs, "lstat", async (file, ...args) => {
    for (const [index, leaf] of f.files.entries()) if (samePath(file, leaf)) counts[index]++;
    return lstat(file, ...args);
  });
  await r.window.check(f.files[0]); const firstDepth = r.directoryCalls();
  await r.window.check(f.files[1]); assert.equal(r.directoryCalls(), 2 * firstDepth);
  await r.window.check(f.files[0]); await r.window.check(f.files[1]);
  assert.equal(r.directoryCalls(), 2 * firstDepth); assert.deepEqual(counts, [2, 2]);
  await r.window.end(); assert.deepEqual(counts, [4, 4]);
});

test("new checker windows do not inherit prior path-plan or filesystem observations", async t => {
  const f = await fixture(t, 1), a = plannedWindow(), b = plannedWindow();
  await a.window.check(f.files[0]); await a.window.end();
  await b.window.check(f.files[0]); await b.window.end();
  assert(a.directoryCalls() > 0); assert.equal(a.directoryCalls(), b.directoryCalls());
  assert.equal(a.work.statChecks, b.work.statChecks);
  assert.equal(a.work.canonicalReads, b.work.canonicalReads);
  assert.equal(a.work.endCanonicalReads, b.work.endCanonicalReads);
});

test("concurrent plan reuse does not mutate its ordered array or share actual leaf stats", async t => {
  const f = await fixture(t, 1), r = plannedWindow(), lstat = fs.lstat.bind(fs);
  let leafStats = 0;
  t.mock.method(fs, "lstat", async (file, ...args) => { if (samePath(file, f.files[0])) leafStats++; return lstat(file, ...args); });
  await Promise.all(Array.from({ length: 8 }, () => r.window.check(f.files[0])));
  const depth = r.directoryCalls(); assert(depth > 0);
  assert.equal(r.work.statRequests, 8 * depth); assert.equal(leafStats, 8);
  await r.window.check(f.files[0]); assert.equal(r.directoryCalls(), depth);
  assert.equal(r.work.statRequests, 9 * depth); assert.equal(leafStats, 9);
  await r.window.end(); assert.equal(leafStats, 11);
  await assert.rejects(r.window.check(f.files[0]), /closing or closed/);
  assert.equal(r.directoryCalls(), depth, "a sealed window cannot reopen through a cached syntax plan");
});
