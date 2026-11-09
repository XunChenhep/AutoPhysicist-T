// Neutral acquisition scheduling only: genuine filesystem operations, no
// task/model/HTTP data or permission, and no performance acceptance claim.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { plainPathWindow } from "../../lightweight/blind/plainPathWindow.mjs";
import { proofReadWindow } from "../../lightweight/blind/proofReadWindow.mjs";

const need = (value, why) => { if (!value) throw new Error(why); };
const samePath = (a, b) => process.platform === "win32"
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b);
const originalImmediate = globalThis.setImmediate;
const turn = () => new Promise(resolve => originalImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const outcome = promise => promise.then(() => null, error => error);
const entriesOf = file => {
  const entries = [];
  for (let at = path.resolve(file);;) {
    entries.push(at); const parent = path.dirname(at);
    if (parent === at) return entries;
    at = parent;
  }
};

async function fixture(t, count = 2, separateParents = false) {
  const parent = path.resolve(os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, "ap-ready-batch-"));
  t.after(async () => {
    assert.equal(path.dirname(root), parent);
    assert.match(path.basename(root), /^ap-ready-batch-/);
    const stat = await fs.lstat(root);
    assert(stat.isDirectory() && !stat.isSymbolicLink());
    await fs.rm(root, { recursive: true });
  });
  const directory = path.join(root, "evidence"); await fs.mkdir(directory);
  const files = [];
  for (let index = 0; index < count; index++) {
    const at = separateParents ? path.join(directory, `branch-${index}`) : directory;
    if (separateParents) await fs.mkdir(at);
    const file = path.join(at, `opaque-${index}.bin`);
    await fs.writeFile(file, "neutral opaque bytes"); files.push(file);
  }
  return { root, directory, files };
}

test("one same-turn ready callback schedules all unique ancestors without caching their stats", async t => {
  const f = await fixture(t, 24, true), work = {};
  const window = plainPathWindow({ need, samePath, work });
  const lstat = fs.lstat.bind(fs), flushes = [], starts = new Map();
  const leaves = new Set(f.files), release = deferred(), full = deferred();
  let held = true, active = 0, maximum = 0, calls = 0;
  t.mock.method(globalThis, "setImmediate", (callback, ...args) => {
    flushes.push(() => callback(...args)); return { neutralReady: true };
  });
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (!held) return lstat(file, ...args);
    starts.set(file, (starts.get(file) ?? 0) + 1);
    active++; calls++; maximum = Math.max(maximum, active);
    const native = lstat(file, ...args);
    if (calls === 8) full.resolve();
    try { await release.promise; return await native; } finally { active--; }
  });
  t.after(() => { held = false; release.resolve(); for (const flush of flushes.splice(0)) originalImmediate(flush); });
  const jobs = f.files.map(file => window.check(file));
  await full.promise;
  assert.equal(flushes.length, 1, "all unique ready ancestors share scheduling, not a sampled result");
  assert.equal(calls, 8); assert.equal(active, 8);
  assert([...starts.keys()].every(file => leaves.has(file)), "ready ancestors have not dispatched");
  const flush = flushes.shift(); flush();
  assert.equal(calls, 8, "the native-operation cap still applies after ready flush");
  release.resolve(); await Promise.all(jobs);
  assert.equal(maximum, 8); assert.equal(active, 0); assert.equal(work.maxActiveStats, 8);
  for (const file of f.files) assert.equal(starts.get(file), 1, "each leaf has its own real stat");
  for (const ancestor of new Set(f.files.flatMap(file => entriesOf(file).slice(1)))) {
    assert.equal(starts.get(ancestor), 1, "every unique deferred ancestor performs one actual operation");
  }
  held = false; await window.end();
  assert(work.endCanonicalReads > 24, "all observed ancestors and leaves receive the independent final fence");
});

test("a queue longer than eight stays FIFO, drains consumed slots, and accepts a later fresh batch", async t => {
  const f = await fixture(t, 27), work = {}, window = plainPathWindow({ need, samePath, work });
  const lstat = fs.lstat.bind(fs), release = deferred(), full = deferred();
  const leafStarts = [], leaves = new Set(f.files); let first = true, starts = 0, active = 0, maximum = 0;
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (!first) { if (leaves.has(file)) leafStarts.push(file); return lstat(file, ...args); }
    active++; starts++; maximum = Math.max(maximum, active);
    if (leaves.has(file)) leafStarts.push(file);
    const native = lstat(file, ...args); if (starts === 8) full.resolve();
    try { await release.promise; return await native; } finally { active--; }
  });
  t.after(() => release.resolve());
  const jobs = f.files.map(file => window.check(file));
  await full.promise; await turn();
  assert.equal(starts, 8); release.resolve(); await Promise.all(jobs);
  assert.deepEqual(leafStarts, f.files, "queued leaves dispatch exactly once in insertion order");
  assert.equal(active, 0); assert.equal(maximum, 8);
  first = false; await Promise.all(f.files.map(file => window.check(file)));
  assert.deepEqual(leafStarts, [...f.files, ...f.files], "a drained queue resets without losing or replaying entries");
  await window.end();
  for (const file of f.files) assert.equal(leafStarts.filter(at => at === file).length, 4,
    "two ordinary fresh requests plus two genuinely fresh final stats");
});

test("flush retains an undispatched ancestor entry, while a post-dispatch arrival obtains a new stat", async t => {
  const f = await fixture(t, 10), work = {}, window = plainPathWindow({ need, samePath, work });
  const lstat = fs.lstat.bind(fs), firstEight = deferred(), releaseLeaves = deferred();
  const ancestorStarted = deferred(), releaseAncestor = deferred(), flushes = [];
  const leaves = new Set(f.files); let holdReady = true, leafStarts = 0, ancestorStarts = 0;
  t.mock.method(globalThis, "setImmediate", (callback, ...args) => {
    if (!holdReady) return originalImmediate(callback, ...args);
    flushes.push(() => callback(...args)); return { neutralReady: true };
  });
  t.mock.method(fs, "lstat", async (file, ...args) => {
    const native = lstat(file, ...args);
    if (leaves.has(file) && ++leafStarts <= 8) {
      if (leafStarts === 8) firstEight.resolve();
      const value = await native; await releaseLeaves.promise; return value;
    }
    if (samePath(file, f.directory) && ++ancestorStarts === 1) {
      ancestorStarted.resolve(); const value = await native; await releaseAncestor.promise; return value;
    }
    return native;
  });
  t.after(() => {
    holdReady = false; releaseLeaves.resolve(); releaseAncestor.resolve();
    for (const flush of flushes.splice(0)) originalImmediate(flush);
  });
  const first = f.files.map(file => window.check(file));
  await firstEight.promise; assert.equal(flushes.length, 1); flushes.shift()();
  assert.equal(ancestorStarts, 0, "flushed ancestors remain behind the occupied scheduler");
  const beforeDispatch = window.check(f.files[0]);
  assert.equal(flushes.length, 0, "before-dispatch join does not allocate a replacement ready entry");
  holdReady = false; releaseLeaves.resolve(); await ancestorStarted.promise;
  const afterDispatch = window.check(f.files[0]);
  await afterDispatch;
  assert.equal(ancestorStarts, 2, "the old pending native operation has no post-dispatch joiners");
  assert(work.ancestorQueuedJoins >= 10);
  releaseAncestor.resolve(); await Promise.all([...first, beforeDispatch]); await window.end();
  assert.equal(ancestorStarts, 4, "neither final stat is a queued-entry or prior-result hit");
});

test("end drains an unflushed ready batch and all started native operations before closing", async t => {
  const f = await fixture(t, 1), work = {}, window = plainPathWindow({ need, samePath, work });
  const lstat = fs.lstat.bind(fs), flushes = [], started = deferred(), release = deferred();
  let holdReady = true, directoryStarts = 0, finished = false;
  t.mock.method(globalThis, "setImmediate", (callback, ...args) => {
    if (!holdReady) return originalImmediate(callback, ...args);
    flushes.push(() => callback(...args)); return { neutralReady: true };
  });
  t.mock.method(fs, "lstat", async (file, ...args) => {
    const native = lstat(file, ...args);
    if (samePath(file, f.directory) && ++directoryStarts === 1) {
      started.resolve(); const value = await native; await release.promise; return value;
    }
    return native;
  });
  t.after(() => { holdReady = false; release.resolve(); for (const flush of flushes.splice(0)) originalImmediate(flush); });
  const job = window.check(f.files[0]), finish = window.end().then(() => { finished = true; });
  await turn(); assert.equal(flushes.length, 1); assert.equal(directoryStarts, 0); assert.equal(finished, false);
  holdReady = false; flushes.shift()(); await started.promise; await turn();
  assert.equal(finished, false, "ending cannot abandon a started metadata operation");
  release.resolve(); await Promise.all([job, finish]);
  assert.equal(directoryStarts, 3); assert.equal(work.endCanonicalReads, entriesOf(f.files[0]).length);
  await assert.rejects(window.check(f.files[0]), /closing or closed/);
});

test("sync and async sampling failures still drain the fixed path list and retain leaf-index priority", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  const lstat = fs.lstat.bind(fs), release = deferred(), lastStarted = deferred();
  const entries = entriesOf(f.files[0]), starts = [], first = new Error("neutral leaf failure"), later = new Error("neutral later failure");
  let held = true, settled = false, endSettled = false;
  t.mock.method(fs, "lstat", (file, ...args) => {
    starts.push(file);
    if (samePath(file, entries[0])) throw first;
    if (samePath(file, entries[1])) return Promise.reject(later);
    const native = lstat(file, ...args);
    if (held && samePath(file, entries.at(-1))) {
      lastStarted.resolve(); return native.then(async value => { await release.promise; return value; });
    }
    return native;
  });
  t.after(() => release.resolve());
  const job = outcome(window.check(f.files[0])).then(error => { settled = true; return error; });
  await lastStarted.promise;
  const finish = outcome(window.end()).then(error => { endSettled = true; return error; });
  await turn(); assert.equal(settled, false); assert.equal(endSettled, false);
  assert.deepEqual(starts, entries, "the synchronous refusal did not drop the rest of the fixed FIFO list");
  held = false; release.resolve(); assert.equal(await job, first); assert.equal(await finish, first);
});

test("original proofReadWindow still completes nineteen jobs and returns the lowest input error", async t => {
  const f = await fixture(t, 19), window = plainPathWindow({ need, samePath });
  const lstat = fs.lstat.bind(fs), lowStarted = deferred(), releaseLow = deferred(), othersDone = deferred();
  const low = new Error("neutral low-index failure"), high = new Error("neutral high-index failure");
  let done = 0, settled = false;
  t.mock.method(fs, "lstat", (file, ...args) => {
    if (samePath(file, f.files[2])) {
      const native = lstat(file, ...args); lowStarted.resolve();
      return native.then(async () => { await releaseLow.promise; throw low; });
    }
    if (samePath(file, f.files[7])) return lstat(file, ...args).then(() => { throw high; });
    return lstat(file, ...args);
  });
  t.after(() => releaseLow.resolve());
  const all = outcome(proofReadWindow(f.files, async file => {
    try { await window.check(file); } finally { if (++done === 18) othersDone.resolve(); }
  })).then(error => { settled = true; return error; });
  await lowStarted.promise; await othersDone.promise;
  assert.equal(done, 18); assert.equal(settled, false, "a higher-index failure cannot short-circuit the lower-index in-flight read");
  releaseLow.resolve(); assert.equal(await all, low); assert.equal(done, 19);
  await assert.rejects(window.end(), error => error === high,
    "the original window poison preserves its first observed failure independently of the outer index ordering");
});

test("a shared failed entry fans out unchanged while successful leaf observations retain true final reads", async t => {
  const f = await fixture(t, 6), work = {}, window = plainPathWindow({ need, samePath, work });
  const lstat = fs.lstat.bind(fs), problem = new Error("neutral shared ancestor refused");
  let directoryStarts = 0, leafStarts = 0;
  t.mock.method(fs, "lstat", (file, ...args) => {
    if (f.files.includes(file)) leafStarts++;
    if (samePath(file, f.directory)) { directoryStarts++; return lstat(file, ...args).then(() => { throw problem; }); }
    return lstat(file, ...args);
  });
  const result = await Promise.allSettled(f.files.map(file => window.check(file)));
  assert.equal(directoryStarts, 1); assert.equal(leafStarts, 6);
  assert(result.every(row => row.status === "rejected" && row.reason === problem));
  await assert.rejects(window.end(), error => error === problem);
  assert.equal(leafStarts, 18, "each successful leaf observation is independently sampled twice at the real end");
  assert.equal(work.endCanonicalReads, 6);
});

test("a real ancestor redirect after observation still fails the independent fresh end", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  await window.check(f.files[0]);
  const alternate = path.join(f.root, "alternative"); await fs.mkdir(alternate);
  await fs.writeFile(path.join(alternate, path.basename(f.files[0])), "neutral opaque bytes");
  await fs.rename(f.directory, f.directory + ".original");
  await fs.symlink(alternate, f.directory, process.platform === "win32" ? "junction" : "dir");
  assert((await fs.lstat(f.directory)).isSymbolicLink());
  await assert.rejects(window.end(), /identity\/canonicality changed/);
  await assert.rejects(window.check(f.files[0]), /closing or closed/);
});
