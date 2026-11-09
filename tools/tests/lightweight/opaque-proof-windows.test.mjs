// Real neutral files only. No native author, relay, HTTP or scientific task.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createHash } from "node:crypto";
import { opaqueExecutableDigest, withOpaqueDigestWindow } from "../../lightweight/blind/opaqueDigestWindow.mjs";
import { plainPathWindow } from "../../lightweight/blind/plainPathWindow.mjs";
const sha = raw => createHash("sha256").update(raw).digest("hex");
const samePath = (a, b) => process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);
const need = (ok, why) => { if (!ok) throw new Error(why); };

async function fixture(t) {
  const parent = os.tmpdir(), root = await fs.mkdtemp(path.join(parent, "ap-proof-windows-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(parent));
    assert.match(path.basename(root), /^ap-proof-windows-/);
    const stat = await fs.lstat(root); assert(stat.isDirectory() && !stat.isSymbolicLink());
    await fs.rm(root, { recursive: true });
  });
  const file = path.join(root, "neutral-binary.bin"), raw = Buffer.alloc(8192, 73);
  await fs.writeFile(file, raw);
  return { root, file, raw };
}

test("nine nested executable references use exactly two actual byte reads, not nine verdicts", async t => {
  const f = await fixture(t), work = {}, open = fs.open.bind(fs); let opens = 0;
  t.mock.method(fs, "open", async (...args) => { if (samePath(args[0], f.file)) opens++; return open(...args); });
  const result = await withOpaqueDigestWindow(async () => {
    for (let n = 0; n < 9; n++) await withOpaqueDigestWindow(async () => assert.equal(await opaqueExecutableDigest(f.file), sha(f.raw)));
    return "opaque-neutral-value";
  }, { work });
  assert.equal(result, "opaque-neutral-value"); assert.equal(opens, 2);
  assert.deepEqual(work, { initialReads: 1, bytesRead: 2 * f.raw.length, repeatedReferences: 8, endReads: 1 });
});

test("parallel references share only initial executable acquisition and all settle before end", async t => {
  const f = await fixture(t), work = {};
  await withOpaqueDigestWindow(async () => assert.deepEqual(await Promise.all(Array.from({ length: 12 }, () => opaqueExecutableDigest(f.file))), Array(12).fill(sha(f.raw))), { work });
  assert.equal(work.initialReads, 1); assert.equal(work.endReads, 1); assert.equal(work.repeatedReferences, 11);
});

test("separate and simultaneous windows never reuse previous digests", async t => {
  const f = await fixture(t), work1 = {}, work2 = {};
  await Promise.all([work1, work2].map(work => withOpaqueDigestWindow(() => opaqueExecutableDigest(f.file), { work })));
  assert.equal(work1.initialReads + work1.endReads, 2); assert.equal(work2.initialReads + work2.endReads, 2);
  await fs.writeFile(f.file, "new bytes");
  const work3 = {}; assert.equal(await withOpaqueDigestWindow(() => opaqueExecutableDigest(f.file), { work: work3 }), sha("new bytes"));
  assert.equal(work3.initialReads + work3.endReads, 2);
});

test("fresh executable end refuses changed bytes after a successful initial observation", async t => {
  const f = await fixture(t), work = {};
  await assert.rejects(withOpaqueDigestWindow(async () => {
    assert.equal(await opaqueExecutableDigest(f.file), sha(f.raw)); await fs.writeFile(f.file, Buffer.alloc(f.raw.length, 74)); return "would-be-success";
  }, { work }), /changed at the fresh end/);
  assert.equal(work.endReads, 1);
});

test("caught identity drift poisons the executable window even if the bytes are restored", async t => {
  const f = await fixture(t);
  await assert.rejects(withOpaqueDigestWindow(async () => {
    await opaqueExecutableDigest(f.file); await fs.writeFile(f.file, "changed");
    await assert.rejects(opaqueExecutableDigest(f.file), /identity drifted/); await fs.writeFile(f.file, f.raw); return "must-refuse";
  }));
});

test("every original expected SHA comparison remains a caller check", async t => {
  const f = await fixture(t), work = {};
  await assert.rejects(withOpaqueDigestWindow(async () => {
    assert.equal(await opaqueExecutableDigest(f.file), sha(f.raw)); assert.equal(await opaqueExecutableDigest(f.file), sha("wrong expected pin"));
  }, { work }), { code: "ERR_ASSERTION" });
  assert.equal(work.initialReads, 1); assert.equal(work.endReads, 1);
});

test("read-only gate failure still drains true executable end reads", async t => {
  const f = await fixture(t), work = {}, problem = new Error("neutral gate refuses");
  await assert.rejects(withOpaqueDigestWindow(async () => { await opaqueExecutableDigest(f.file); throw problem; }, { work }), error => error === problem);
  assert.equal(work.endReads, 1);
});

test("unawaited executable job cannot escape the gate or return a successful digest", async t => {
  const f = await fixture(t); let job;
  await assert.rejects(withOpaqueDigestWindow(async () => { job = opaqueExecutableDigest(f.file); return "early"; }), /outlived/);
  await assert.rejects(job, /outlived/);
});

test("a context retained by a later callback cannot read through a closed window", async t => {
  const f = await fixture(t); let callback;
  const ready = new Promise(resolve => { callback = resolve; });
  let late;
  await withOpaqueDigestWindow(async () => { await opaqueExecutableDigest(f.file); late = ready.then(() => opaqueExecutableDigest(f.file)); });
  callback(); await assert.rejects(late, /closing or closed/);
});

test("plain paths stat every reference but perform one canonical read per exact face and true final rereads", async t => {
  const f = await fixture(t), work = {}, window = plainPathWindow({ need, samePath, work });
  const realpath = fs.realpath.bind(fs); let leafCanonicalReads = 0;
  t.mock.method(fs, "realpath", async (...args) => { if (samePath(args[0], f.file)) leafCanonicalReads++; return realpath(...args); });
  await window.check(f.file); const first = { ...work };
  for (let n = 0; n < 9; n++) await window.check(f.file);
  // Other test processes may create siblings under the shared OS TEMP. Such
  // changed ancestor faces must be resolved again, not counted as memo hits.
  assert.equal(leafCanonicalReads, 1);
  assert.equal(work.statChecks, first.statChecks * 10);
  assert.equal(work.canonicalIdentityHits + work.canonicalReads, work.statChecks);
  await window.end(); assert.equal(work.endCanonicalReads, first.statChecks); assert.equal(leafCanonicalReads, 2);
  await assert.rejects(window.check(f.file), /closed/);
});

test("canonical path is genuinely re-resolved at end even when all stat faces still match", async t => {
  const f = await fixture(t), realpath = fs.realpath.bind(fs); let redirected = false;
  t.mock.method(fs, "realpath", async (...args) => redirected && samePath(args[0], f.file) ? path.join(f.root, "other") : realpath(...args));
  const window = plainPathWindow({ need, samePath }); await window.check(f.file); redirected = true;
  await assert.rejects(window.end(), /canonicality changed/);
});

test("a later plain-path window really re-observes canonicality", async t => {
  const f = await fixture(t), work1 = {}, work2 = {};
  const a = plainPathWindow({ need, samePath, work: work1 }); await a.check(f.file); await a.end();
  const b = plainPathWindow({ need, samePath, work: work2 }); await b.check(f.file); await b.end();
  assert.equal(work2.canonicalReads, work1.canonicalReads); assert.equal(work2.endCanonicalReads, work1.endCanonicalReads);
});

test("plain-path file identity changes between observation and end refuse", async t => {
  const f = await fixture(t), window = plainPathWindow({ need, samePath });
  await window.check(f.file); await fs.rename(f.file, `${f.file}.old`); await fs.writeFile(f.file, f.raw);
  await assert.rejects(window.end(), /identity\/canonicality changed/);
});

test("changed stat face forces actual canonical observation rather than a remembered verdict", async t => {
  const f = await fixture(t), work = {}, window = plainPathWindow({ need, samePath, work });
  await window.check(f.file); const first = work.canonicalReads;
  await fs.writeFile(f.file, "a different-sized neutral file"); await window.check(f.file);
  assert(work.canonicalReads > first); await window.end();
});

test("plain-path finish drains a check already started, then performs all true end checks", async t => {
  const f = await fixture(t), work = {}, window = plainPathWindow({ need, samePath, work });
  const job = window.check(f.file); await window.end(); await job;
  assert.equal(work.endCanonicalReads, work.canonicalReads); assert(work.endCanonicalReads > 0);
});

test("caught plain-path failure cannot become a successful final check", async t => {
  const f = await fixture(t), window = plainPathWindow({ need, samePath });
  await window.check(f.file); await assert.rejects(window.check(path.join(f.root, "absent")));
  await assert.rejects(window.end());
});

test("caught invalid path/digest input still poisons its own window", async t => {
  const f = await fixture(t), window = plainPathWindow({ need, samePath });
  await window.check(f.file); await assert.rejects(window.check("relative")); await assert.rejects(window.end());
  await assert.rejects(withOpaqueDigestWindow(async () => { await opaqueExecutableDigest(f.file); await assert.rejects(opaqueExecutableDigest(null)); return "not-admitted"; }));
});

test("unrelated sibling creation does not masquerade as ancestor replacement", async t => {
  const f = await fixture(t), window = plainPathWindow({ need, samePath });
  await window.check(f.file); await fs.mkdir(path.join(f.root, "unrelated-sibling")); await window.end();
});

test("concurrent identical canonical faces share resolution but not their fresh lstat", { timeout: 5000 }, async t => {
  const f = await fixture(t), work = {}, window = plainPathWindow({ need, samePath, work });
  const realpath = fs.realpath.bind(fs), lstat = fs.lstat.bind(fs);
  let release, started, fileStats = 0, fileResolves = 0;
  const held = new Promise(done => { release = done; });
  t.after(() => release());
  const arrived = new Promise(done => { started = done; });
  t.mock.method(fs, "lstat", async (...args) => { if (samePath(args[0], f.file)) fileStats++; return lstat(...args); });
  t.mock.method(fs, "realpath", async (...args) => {
    if (samePath(args[0], f.file)) { fileResolves++; if (fileResolves === 1) { started(); await held; } }
    return realpath(...args);
  });
  const first = window.check(f.file); await arrived;
  const others = Array.from({ length: 8 }, () => window.check(f.file));
  while (fileStats < 9 || (work.canonicalPendingJoins ?? 0) < 8) await new Promise(done => setImmediate(done));
  assert.equal(fileStats, 9); assert.equal(fileResolves, 1);
  release(); await Promise.all([first, ...others]); await window.end();
  assert.equal(fileStats, 11); assert.equal(fileResolves, 2, "end really resolves again");
});

test("failed shared canonical resolution poisons all consumers and the fresh fence", { timeout: 5000 }, async t => {
  const f = await fixture(t), work = {}, window = plainPathWindow({ need, samePath, work });
  const realpath = fs.realpath.bind(fs); let release, started;
  const held = new Promise(done => { release = done; }), arrived = new Promise(done => { started = done; });
  t.after(() => release());
  let firstResolve = true;
  t.mock.method(fs, "realpath", async (...args) => {
    if (samePath(args[0], f.file) && firstResolve) { firstResolve = false; started(); await held; return path.join(f.root, "redirected"); }
    return realpath(...args);
  });
  const first = window.check(f.file); await arrived;
  const second = window.check(f.file);
  while ((work.canonicalPendingJoins ?? 0) < 1) await new Promise(done => setImmediate(done));
  const settled = Promise.allSettled([first, second]); release();
  assert.deepEqual((await settled).map(row => row.status), ["rejected", "rejected"]);
  await assert.rejects(window.end(), /Redirected/);
});
