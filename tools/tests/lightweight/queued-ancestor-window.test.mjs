// Neutral filesystem scheduling regressions only. No task, API, author or
// scientific payload is read. These are acquisition checks, not qualification.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { plainPathWindow } from "../../lightweight/blind/plainPathWindow.mjs";

const need = (value, why) => { if (!value) throw new Error(why); };
const samePath = (a, b) => process.platform === "win32"
  ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  : path.resolve(a) === path.resolve(b);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const originalImmediate = globalThis.setImmediate;
const turn = () => new Promise(resolve => originalImmediate(resolve));

async function fixture(t, count = 2) {
  const parent = path.resolve(os.tmpdir());
  const root = await fs.mkdtemp(path.join(parent, "ap-queued-ancestor-"));
  t.after(async () => {
    assert.equal(path.dirname(root), parent);
    assert.match(path.basename(root), /^ap-queued-ancestor-/);
    const stat = await fs.lstat(root);
    assert(stat.isDirectory() && !stat.isSymbolicLink());
    await fs.rm(root, { recursive: true });
  });
  const directory = path.join(root, "evidence");
  await fs.mkdir(directory);
  const files = Array.from({ length: count }, (_, index) => path.join(directory, `opaque-${index}.bin`));
  for (const file of files) await fs.writeFile(file, "neutral opaque bytes");
  return { root, directory, files };
}

// Let every leaf perform its own actual lstat and actual canonical resolution,
// then release their continuations together. No fake stat face is supplied.
function alignLeaves(t, files, hooks = {}) {
  const lstat = fs.lstat.bind(fs), realpath = fs.realpath.bind(fs);
  const statsArrived = deferred(), releaseStats = deferred();
  const canonArrived = deferred(), releaseCanon = deferred();
  let leafStats = 0, leafCanon = 0;
  const isLeaf = file => files.some(value => samePath(value, file));
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (!isLeaf(file)) return hooks.stat ? hooks.stat(file, args, lstat) : lstat(file, ...args);
    const value = await lstat(file, ...args);
    leafStats++;
    if (leafStats <= files.length) {
      if (leafStats === files.length) statsArrived.resolve();
      await releaseStats.promise;
    }
    return value;
  });
  t.mock.method(fs, "realpath", async (file, ...args) => {
    const value = await realpath(file, ...args);
    if (isLeaf(file)) {
      leafCanon++;
      if (leafCanon <= files.length) {
        if (leafCanon === files.length) canonArrived.resolve();
        await releaseCanon.promise;
      }
    }
    return value;
  });
  t.after(() => { releaseStats.resolve(); releaseCanon.resolve(); });
  return {
    async release() {
      await statsArrived.promise; releaseStats.resolve();
      await canonArrived.promise; releaseCanon.resolve();
    },
    counts: () => ({ leafStats, leafCanon }),
  };
}

test("pre-dispatch ancestor joiners share one actual stat while every leaf stays fresh", async t => {
  const f = await fixture(t, 8), work = {}, window = plainPathWindow({ need, samePath, work });
  let ancestorStats = 0;
  const aligned = alignLeaves(t, f.files, { stat: async (file, args, lstat) => {
    if (samePath(file, f.directory)) ancestorStats++;
    return lstat(file, ...args);
  } });
  const jobs = f.files.map(file => window.check(file));
  await aligned.release(); await Promise.all(jobs);
  assert.equal(ancestorStats, 1, "all joiners were registered before the single real dispatch");
  assert.equal(aligned.counts().leafStats, 8, "leaf lstat operations are never shared");
  assert(work.ancestorQueuedJoins >= 7);
  assert(work.statRequests > work.statChecks, "requests and real acquisition counts are distinct");
  await window.end();
  assert.equal(ancestorStats, 3, "true end independently stats the directory twice");
  assert.equal(aligned.counts().leafStats, 24, "true end performs two new stats for each leaf");
  assert(work.endCanonicalReads > 0);
});

test("a caller arriving after ancestor dispatch gets a genuinely new stat", async t => {
  const f = await fixture(t, 1), work = {}, window = plainPathWindow({ need, samePath, work });
  const lstat = fs.lstat.bind(fs), started = deferred(), release = deferred();
  let ancestorStats = 0, leafStats = 0;
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (samePath(file, f.files[0])) leafStats++;
    if (!samePath(file, f.directory)) return lstat(file, ...args);
    ancestorStats++;
    const operation = lstat(file, ...args); // actual operation starts now
    if (ancestorStats === 1) {
      started.resolve(); const value = await operation; await release.promise; return value;
    }
    return operation;
  });
  t.after(() => release.resolve());
  const first = window.check(f.files[0]);
  await started.promise;
  const second = window.check(f.files[0]);
  await second;
  assert.equal(ancestorStats, 2, "an already-dispatched operation cannot acquire a late joiner");
  assert.equal(leafStats, 2);
  release.resolve(); await first; await window.end();
  assert.equal(ancestorStats, 4, "end is not a queued-stat cache hit");
});

test("end waits for a queued but not yet dispatched ancestor acquisition", async t => {
  const f = await fixture(t, 1), work = {}, window = plainPathWindow({ need, samePath, work });
  const scheduled = deferred(), lstat = fs.lstat.bind(fs);
  const waiting = [];
  let hold = true, ancestorStats = 0, ended = false;
  t.mock.method(globalThis, "setImmediate", (callback, ...args) => {
    if (hold) { waiting.push(() => callback(...args)); scheduled.resolve(); return { neutralQueued: true }; }
    return originalImmediate(callback, ...args);
  });
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (samePath(file, f.directory)) ancestorStats++;
    return lstat(file, ...args);
  });
  t.after(() => { hold = false; for (const job of waiting.splice(0)) originalImmediate(job); });
  const job = window.check(f.files[0]);
  await scheduled.promise;
  const finish = window.end().then(() => { ended = true; });
  await turn();
  assert.equal(ancestorStats, 0, "the queued operation really has not started");
  assert.equal(ended, false, "a queued reader is included in the drain");
  hold = false; for (const queued of waiting.splice(0)) originalImmediate(queued);
  await Promise.all([job, finish]);
  assert.equal(ancestorStats, 3);
  assert(work.endCanonicalReads > 0);
});

test("one shared ancestor failure fans out unchanged and poisons the genuine final fence", async t => {
  const f = await fixture(t), work = {}, window = plainPathWindow({ need, samePath, work });
  const problem = new Error("neutral ancestor acquisition refused");
  let ancestorStats = 0;
  const aligned = alignLeaves(t, f.files, { stat: async (file, args, lstat) => {
    if (samePath(file, f.directory)) { ancestorStats++; throw problem; }
    return lstat(file, ...args);
  } });
  const all = Promise.allSettled(f.files.map(file => window.check(file)));
  await aligned.release();
  const failures = await all;
  assert.equal(ancestorStats, 1);
  assert(failures.every(row => row.status === "rejected" && row.reason === problem));
  await assert.rejects(window.end(), error => error === problem);
  assert(work.endCanonicalReads >= 2, "successful leaf observations still receive a real final fence");
  assert.equal(aligned.counts().leafStats, 6);
});

test("separate checker windows do not share a queued ancestor operation", async t => {
  const f = await fixture(t), workA = {}, workB = {};
  const a = plainPathWindow({ need, samePath, work: workA }), b = plainPathWindow({ need, samePath, work: workB });
  let ancestorStats = 0;
  const aligned = alignLeaves(t, f.files, { stat: async (file, args, lstat) => {
    if (samePath(file, f.directory)) ancestorStats++;
    return lstat(file, ...args);
  } });
  const jobs = [a.check(f.files[0]), b.check(f.files[1])];
  await aligned.release(); await Promise.all(jobs);
  assert.equal(ancestorStats, 2, "queue ownership is private to one window");
  await Promise.all([a.end(), b.end()]);
  assert.equal(ancestorStats, 6);
});

test("real directory replacement is refused instead of reusing a prior ancestor face", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  await window.check(f.files[0]);
  const old = await fs.lstat(f.directory, { bigint: true });
  await fs.rename(f.directory, f.directory + ".original");
  await fs.mkdir(f.directory); await fs.writeFile(f.files[0], "neutral opaque bytes");
  const current = await fs.lstat(f.directory, { bigint: true });
  assert.notEqual(String(current.ino), String(old.ino));
  await assert.rejects(window.check(f.files[0]), /ancestor identity changed/);
  await assert.rejects(window.end());
});

test("real junction or directory link is refused by both a later check and fresh end", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  await window.check(f.files[0]);
  const alternate = path.join(f.root, "alternative");
  await fs.mkdir(alternate); await fs.writeFile(path.join(alternate, path.basename(f.files[0])), "neutral opaque bytes");
  await fs.rename(f.directory, f.directory + ".original");
  await fs.symlink(alternate, f.directory, process.platform === "win32" ? "junction" : "dir");
  assert.equal((await fs.lstat(f.directory)).isSymbolicLink(), true);
  await assert.rejects(window.check(f.files[0]), /Redirected evidence path/);
  await assert.rejects(window.end());
});

test("real ancestor replacement after the last check cannot pass the independent end", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  await window.check(f.files[0]);
  await fs.rename(f.directory, f.directory + ".original");
  await fs.mkdir(f.directory); await fs.writeFile(f.files[0], "neutral opaque bytes");
  await assert.rejects(window.end(), /identity\/canonicality changed/);
  await assert.rejects(window.check(f.files[0]), /closing or closed/);
});

test("full path prefetch starts at most eight actual metadata operations per checker", async t => {
  const f = await fixture(t, 24), work = {}, window = plainPathWindow({ need, samePath, work });
  const lstat = fs.lstat.bind(fs), full = deferred(), release = deferred();
  let observing = true, active = 0, maximum = 0, starts = 0;
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (!observing) return lstat(file, ...args);
    active++; starts++; maximum = Math.max(maximum, active);
    const native = lstat(file, ...args);
    if (starts === 8) full.resolve();
    try { await release.promise; return await native; }
    finally { active--; }
  });
  t.after(() => release.resolve());
  const jobs = f.files.map(file => window.check(file));
  await full.promise; await turn();
  assert.equal(starts, 8, "later leaves and queued ancestors wait behind the actual-operation bound");
  assert.equal(active, 8);
  release.resolve(); await Promise.all(jobs);
  assert.equal(active, 0);
  assert.equal(maximum, 8);
  assert.equal(work.maxActiveStats, 8);
  observing = false; await window.end();
});

test("an early stat rejection cannot escape while a later prefetched acquisition is still running", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  const lstat = fs.lstat.bind(fs), started = deferred(), release = deferred();
  const problem = new Error("neutral earliest leaf stat failed");
  let jobSettled = false, fenceSettled = false;
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (samePath(file, f.files[0])) throw problem;
    if (samePath(file, f.directory)) {
      const native = lstat(file, ...args); started.resolve();
      const value = await native; await release.promise; return value;
    }
    return lstat(file, ...args);
  });
  t.after(() => release.resolve());
  const job = window.check(f.files[0]);
  const outcome = job.then(() => { jobSettled = true; return null; }, error => { jobSettled = true; return error; });
  await started.promise;
  const finish = window.end();
  const finished = finish.then(() => { fenceSettled = true; return null; }, error => { fenceSettled = true; return error; });
  await turn();
  assert.equal(jobSettled, false, "the failed check drains all prefetched metadata, not just the first failure");
  assert.equal(fenceSettled, false, "end drains the full check job too");
  release.resolve();
  assert.equal(await outcome, problem, "the original error object is preserved");
  assert.equal(await finished, problem, "the refusal poisons the actual fence unchanged");
});

test("an earlier real link guard keeps priority over a later prefetched stat failure", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  const alternate = path.join(f.root, "alternate"); await fs.mkdir(alternate);
  await fs.rename(f.directory, f.directory + ".original");
  await fs.symlink(alternate, f.directory, process.platform === "win32" ? "junction" : "dir");
  const lstat = fs.lstat.bind(fs), later = new Error("neutral later ancestor stat failed");
  let refuseLater = true, laterCalls = 0, first;
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (refuseLater && samePath(file, f.root)) { laterCalls++; throw later; }
    return lstat(file, ...args);
  });
  try {
    await assert.rejects(window.check(f.directory), error => {
      first = error; return error !== later && error.message === "Redirected evidence path.";
    });
    assert.equal(laterCalls, 1, "the later operation genuinely failed during prefetch");
  } finally { refuseLater = false; }
  await assert.rejects(window.end(), error => error === first);
});

test("an earlier actual canonical guard keeps priority over a later prefetched stat failure", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  const lstat = fs.lstat.bind(fs), realpath = fs.realpath.bind(fs);
  const later = new Error("neutral later parent stat failed");
  let active = true, laterCalls = 0, first;
  t.mock.method(fs, "lstat", async (file, ...args) => {
    if (active && samePath(file, f.directory)) { laterCalls++; throw later; }
    return lstat(file, ...args);
  });
  t.mock.method(fs, "realpath", async (file, ...args) => {
    const actual = await realpath(file, ...args);
    return active && samePath(file, f.files[0]) ? path.join(f.root, "redirected-neutral") : actual;
  });
  try {
    await assert.rejects(window.check(f.files[0]), error => {
      first = error; return error !== later && error.message === "Redirected evidence path.";
    });
    assert.equal(laterCalls, 1);
  } finally { active = false; }
  await assert.rejects(window.end(), error => error === first);
});

test("a post-fence state-job observer does not run before the genuine fresh end has settled", async t => {
  const f = await fixture(t, 1), window = plainPathWindow({ need, samePath });
  const lstat = fs.lstat.bind(fs), started = deferred(), release = deferred();
  let freshEnd = false, held = false, afterFenceObserved = false;
  t.mock.method(fs, "lstat", async (file, ...args) => {
    const native = lstat(file, ...args);
    if (freshEnd && !held && samePath(file, f.files[0])) {
      held = true; started.resolve();
      const value = await native; await release.promise; return value;
    }
    return native;
  });
  t.after(() => release.resolve());
  await window.check(f.files[0]); freshEnd = true;
  const finish = window.end().then(() => { afterFenceObserved = true; });
  await started.promise; await turn();
  assert.equal(afterFenceObserved, false, "this is only an observer; no mutation or permission is fabricated");
  release.resolve(); await finish;
  assert.equal(afterFenceObserved, true);
  await assert.rejects(window.check(f.files[0]), /closing or closed/);
});
