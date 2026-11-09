// Synthetic engineering regressions for bounded copies of owned, quiescent private test fixtures.
// Deferred native-operation gates test admission, full-pipeline joins and failure cleanup.
// No research, model or service fixtures; no atomic snapshot or arbitrary background-timer guarantee.
import assert from "node:assert/strict";
import { constants, promises as fs, type BigIntStats } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { copyPlainFixture } from "./helpers/plainFixtureCopy.js";
import { tempDirectory } from "./helpers/taskFixture.js";

function latch() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
async function within(promise: Promise<unknown>, label: string): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Neutral fixture did not reach ${label}`)), 4_000);
    })]);
  } finally { if (timer) clearTimeout(timer); }
}
const outcomeOf = (promise: Promise<void>) => promise.then(() => ({ ok: true as const }), reason => ({ ok: false as const, reason }));

/** Track the entire promise returned by each installed async hook (or its native passthrough).
 * A product regression that rejects early must not leave these finite mock chains racing TEMP cleanup.
 * This does not purport to drain arbitrary untracked timers or malicious detached work.
 */
function trackAsyncMocks() {
  const pending = new Set<Promise<unknown>>();
  function wrap<T extends (...args: never[]) => Promise<unknown>>(method: T): T {
    return ((...args: Parameters<T>) => {
      const work = Promise.resolve().then(() => Reflect.apply(method, fs, args) as ReturnType<T>);
      pending.add(work);
      void work.then(() => { pending.delete(work); }, () => { pending.delete(work); });
      return work;
    }) as T;
  }
  // These outer wrappers are not another MockTracker layer. Restore their exact descriptors
  // before t.mock.restoreAll() restores the original test hooks, independent of tracker ordering.
  const replacements = [["mkdir", wrap(fs.mkdir)], ["copyFile", wrap(fs.copyFile)], ["chmod", wrap(fs.chmod)],
    ["lstat", wrap(fs.lstat)], ["readdir", wrap(fs.readdir)], ["realpath", wrap(fs.realpath)]] as const;
  const originals = replacements.map(([name]) => {
    const descriptor = Object.getOwnPropertyDescriptor(fs, name);
    if (!descriptor || !("value" in descriptor) || typeof descriptor.value !== "function")
      throw new Error("Neutral async step tracking requires data-method descriptors");
    return { name, descriptor };
  });
  for (const [index, [name, wrapped]] of replacements.entries())
    Object.defineProperty(fs, name, { ...originals[index].descriptor, value: wrapped });
  return {
    get size() { return pending.size; },
    restore(): void { for (const { name, descriptor } of originals) Object.defineProperty(fs, name, descriptor); },
    async drain(): Promise<void> {
      for (;;) {
        await Promise.allSettled([...pending]);
        // Promise continuations may admit the next finite native step after its predecessor settles.
        await new Promise<void>(resolve => setImmediate(resolve));
        if (pending.size === 0) return;
      }
    },
  };
}

const under = (root: string, filename: string) => filename === root || filename.startsWith(`${root}${path.sep}`);
interface Row { relative: string; directory: boolean; info: BigIntStats; bytes: Buffer | null }
async function tree(root: string): Promise<Row[]> {
  const rows: Row[] = [];
  async function visit(relative: string): Promise<void> {
    const filename = path.join(root, relative), info = await fs.lstat(filename, { bigint: true });
    assert.ok(!info.isSymbolicLink() && (info.isDirectory() || info.isFile()));
    rows.push({ relative, directory: info.isDirectory(), info, bytes: info.isFile() ? await fs.readFile(filename) : null });
    if (info.isDirectory()) for (const name of (await fs.readdir(filename)).sort()) await visit(path.join(relative, name));
  }
  await visit("");
  return rows;
}
function comparable(rows: Row[]) {
  return rows.map(row => ({ relative: row.relative, directory: row.directory, mode: row.info.mode,
    nlink: row.directory ? null : row.info.nlink, bytes: row.bytes }));
}
function stableSource(rows: Row[]) {
  return rows.map(row => ({ relative: row.relative, directory: row.directory, mode: row.info.mode, size: row.info.size,
    dev: row.info.dev, ino: row.info.ino, nlink: row.info.nlink, bytes: row.bytes }));
}
async function fixture(t: TestContext) {
  const directory = await tempDirectory(t), source = path.join(directory, "source"), target = path.join(directory, "copy");
  const directories = ["", "a", path.join("a", "nested"), "a-b", "last", "空目录"];
  for (const relative of directories) await fs.mkdir(path.join(source, relative), { mode: 0o750 });
  const files = [path.join("a", "00.bin"), path.join("a", "nested", "01.bin"), path.join("a-b", "02.bin"),
    "03.bin", "04.bin", path.join("last", "05.bin"), "结果 α.bin"];
  for (const [index, relative] of files.entries()) {
    await fs.writeFile(path.join(source, relative), index === 0 ? Buffer.alloc(0) : Buffer.from([0, 255, index, 128, 0, 10]));
    await fs.chmod(path.join(source, relative), index % 2 ? 0o600 : 0o640);
  }
  return { directory, source, target, directories, files: files.sort() };
}

test("bounded plain copy: full sorted preflight, all directories first, <=4 whole file pipelines, original per-file order and final modes/bytes/identities", async t => {
  const { source, target } = await fixture(t), before = await tree(source);
  const expectedFiles = before.filter(row => !row.directory).map(row => row.relative);
  const expectedDirectories = before.filter(row => row.directory).map(row => row.relative);
  const nativeCopy = fs.copyFile.bind(fs), nativeChmod = fs.chmod.bind(fs), nativeLstat = fs.lstat.bind(fs), nativeMkdir = fs.mkdir.bind(fs);
  const firstFour = latch(), release = latch(), seenSource = new Set<string>(), created = new Set<string>();
  const starts: string[] = [], modeOrder: string[] = [], events = new Map<string, string[]>();
  let active = 0, peak = 0;
  const add = (relative: string, event: string) => events.set(relative, [...(events.get(relative) ?? []), event]);
  t.mock.method(fs, "mkdir", async (...args: Parameters<typeof fs.mkdir>) => {
    const filename = String(args[0]);
    if (filename === target) assert.deepEqual([...seenSource].sort(), before.filter(row => row.relative).map(row => row.relative).sort(), "complete live source preflight precedes target publication");
    const result = await nativeMkdir(...args);
    if (under(target, filename)) created.add(path.relative(target, filename));
    return result;
  });
  t.mock.method(fs, "copyFile", async (...args: Parameters<typeof fs.copyFile>) => {
    const relative = path.relative(source, String(args[0]));
    assert.equal(args[1], path.join(target, relative));
    assert.equal(args[2], constants.COPYFILE_EXCL);
    assert.deepEqual([...created].sort(), [...expectedDirectories].sort(), "every destination directory exists before the first file job");
    starts.push(relative); active++; peak = Math.max(peak, active); add(relative, "copy-start");
    if (starts.length === 4) firstFour.release();
    await release.promise;
    await nativeCopy(...args); add(relative, "copy-complete");
  });
  t.mock.method(fs, "chmod", async (...args: Parameters<typeof fs.chmod>) => {
    const filename = String(args[0]);
    if (under(target, filename)) {
      const relative = path.relative(target, filename);
      if (expectedFiles.includes(relative)) add(relative, "chmod");
      else { assert.equal(active, 0, "all file verifications settle before directory modes"); modeOrder.push(relative); }
    }
    return nativeChmod(...args);
  });
  t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
    const filename = String(args[0]), result = await nativeLstat(...args);
    if (filename !== source && under(source, filename)) seenSource.add(path.relative(source, filename));
    const relative = path.relative(target, filename);
    if (under(target, filename) && expectedFiles.includes(relative)) { assert.equal(args[1]?.bigint, true); add(relative, "verify"); active--; }
    return result;
  });
  const tracked = trackAsyncMocks();
  const copied = outcomeOf(copyPlainFixture(source, target));
  let result: Awaited<typeof copied>;
  try {
    await within(firstFour.promise, "four independent file pipelines");
    assert.equal(starts.length, 4); assert.equal(active, 4); assert.equal(peak, 4);
    release.release(); result = await copied;
  } finally {
    firstFour.release(); release.release();
    await copied; await tracked.drain(); tracked.restore(); t.mock.restoreAll();
  }
  assert.equal(result.ok, true);
  assert.equal(active, 0); assert.equal(peak, 4);
  assert.deepEqual(starts, expectedFiles, "dispatch cursor preserves the original DFS file order, not a global full-path sort");
  for (const relative of expectedFiles) assert.deepEqual(events.get(relative), ["copy-start", "copy-complete", "chmod", "verify"]);
  assert.deepEqual(modeOrder, [...expectedDirectories.filter(Boolean)].reverse().concat(""));
  const after = await tree(target);
  assert.deepEqual(comparable(after), comparable(before));
  for (const [index, row] of after.entries()) {
    assert.notDeepEqual([row.info.dev, row.info.ino], [before[index].info.dev, before[index].info.ino]);
    if (!row.directory) assert.equal(row.info.nlink, 1n);
  }
  assert.deepEqual(stableSource(await tree(source)), stableSource(before), "source bytes, native modes and bigint identities remain unchanged (read access time is not asserted)");
});

for (const injected of ["copyFile", "chmod", "lstat", "falsy-copyFile"] as const)
  test(`bounded plain copy: ${injected} first observed reason stops new dispatch, drains started complete pipelines and retains partial evidence`, async t => {
    const { source, target } = await fixture(t), before = await tree(source);
    const expectedFiles = before.filter(row => !row.directory).map(row => row.relative), first = expectedFiles[0];
    const nativeCopy = fs.copyFile.bind(fs), nativeChmod = fs.chmod.bind(fs), nativeLstat = fs.lstat.bind(fs);
    const fourStarted = latch(), failureObserved = latch(), release = latch();
    const starts: string[] = [], verified: string[] = [], directoryModes: string[] = [];
    const reason = injected === "falsy-copyFile" ? undefined : Object.assign(new Error(`Neutral ${injected} failure`), { code: "EIO" });
    let settled = false;
    const fail = async () => { await fourStarted.promise; failureObserved.release(); throw reason; };
    t.mock.method(fs, "copyFile", async (...args: Parameters<typeof fs.copyFile>) => {
      const relative = path.relative(source, String(args[0]));
      starts.push(relative); if (starts.length === 4) fourStarted.release();
      if (relative === first && (injected === "copyFile" || injected === "falsy-copyFile")) return fail();
      if (relative !== first) await release.promise;
      return nativeCopy(...args);
    });
    t.mock.method(fs, "chmod", async (...args: Parameters<typeof fs.chmod>) => {
      const filename = String(args[0]), relative = path.relative(target, filename);
      if (under(target, filename) && !expectedFiles.includes(relative)) directoryModes.push(relative);
      if (filename === path.join(target, first) && injected === "chmod") return fail();
      return nativeChmod(...args);
    });
    t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
      const filename = String(args[0]);
      if (filename === path.join(target, first) && injected === "lstat") return fail();
      const result = await nativeLstat(...args), relative = path.relative(target, filename);
      if (under(target, filename) && expectedFiles.includes(relative)) verified.push(relative);
      return result;
    });
    const tracked = trackAsyncMocks();
    const copied = outcomeOf(copyPlainFixture(source, target)).then(result => { settled = true; return result; });
    let result: Awaited<typeof copied>;
    try {
      await within(failureObserved.promise, "the exact injected failure");
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(settled, false, "the helper cannot reject while three admitted native pipelines are held");
      assert.deepEqual(starts, expectedFiles.slice(0, 4));
      release.release(); result = await copied;
    } finally {
      // Also release the admission latch: a serial/<4-worker mutant may never have opened it.
      fourStarted.release(); failureObserved.release(); release.release();
      await copied; await tracked.drain(); tracked.restore(); t.mock.restoreAll();
    }
    assert.equal(result.ok, false); assert.ok("reason" in result); assert.equal(result.reason, reason, "exact original reason, including undefined");
    assert.deepEqual(starts, expectedFiles.slice(0, 4), "no fifth dispatch after the observed failure");
    assert.deepEqual([...verified].sort(), expectedFiles.slice(1, 4).sort(), "all three other full copy/chmod/lstat pipelines finish before rejection");
    assert.deepEqual(directoryModes, [], "reverse-directory/root modes run only when every file succeeds");
    for (const relative of expectedFiles.slice(1, 4)) {
      assert.deepEqual(await fs.readFile(path.join(target, relative)), before.find(row => row.relative === relative)!.bytes);
      assert.equal((await fs.lstat(path.join(target, relative), { bigint: true })).nlink, 1n);
    }
    for (const relative of expectedFiles.slice(4)) await assert.rejects(fs.lstat(path.join(target, relative)), error => (error as NodeJS.ErrnoException).code === "ENOENT");
    assert.deepEqual(stableSource(await tree(source)), stableSource(before));
  });

test("bounded plain copy: a directory-publication error admits no file job and propagates the exact reason", async t => {
  const { source, target } = await fixture(t), nativeMkdir = fs.mkdir.bind(fs), nativeCopy = fs.copyFile.bind(fs);
  const reason = Object.assign(new Error("Neutral nested mkdir failure"), { code: "EIO" }); let copies = 0;
  t.mock.method(fs, "mkdir", (...args: Parameters<typeof fs.mkdir>) => args[0] === path.join(target, "a", "nested") ? Promise.reject(reason) : nativeMkdir(...args));
  t.mock.method(fs, "copyFile", (...args: Parameters<typeof fs.copyFile>) => { copies++; return nativeCopy(...args); });
  const tracked = trackAsyncMocks(), copying = copyPlainFixture(source, target), copied = outcomeOf(copying);
  try { await assert.rejects(copying, error => error === reason); assert.equal(copies, 0); }
  finally { await copied; await tracked.drain(); tracked.restore(); t.mock.restoreAll(); }
  assert.deepEqual(await fs.readdir(path.join(target, "a")), []);
});

test("bounded plain copy: actual COPYFILE_EXCL refuses an injected destination file without replacing it or retrying", async t => {
  const { source, target } = await fixture(t), before = await tree(source), nativeCopy = fs.copyFile.bind(fs);
  const relative = before.find(row => !row.directory)!.relative, filename = path.join(target, relative), sentinel = Buffer.from([91, 0, 255, 92]);
  let hits = 0;
  t.mock.method(fs, "copyFile", async (...args: Parameters<typeof fs.copyFile>) => {
    if (args[1] === filename) { hits++; await fs.writeFile(filename, sentinel, { flag: "wx" }); }
    assert.equal(args[2], constants.COPYFILE_EXCL);
    return nativeCopy(...args);
  });
  const tracked = trackAsyncMocks(), copying = copyPlainFixture(source, target), copied = outcomeOf(copying);
  try { await assert.rejects(copying, error => (error as NodeJS.ErrnoException).code === "EEXIST"); }
  finally { await copied; await tracked.drain(); tracked.restore(); t.mock.restoreAll(); }
  assert.equal(hits, 1); assert.deepEqual(await fs.readFile(filename), sentinel);
  assert.equal((await fs.lstat(filename, { bigint: true })).nlink, 1n);
  assert.deepEqual(stableSource(await tree(source)), stableSource(before));
});

test("bounded plain copy: lexical ownership/disjoint/absolute boundaries reject before native I/O", async t => {
  const { source, target } = await fixture(t), outside = path.join(os.tmpdir(), "not-an-owned-copy-neutral");
  let nativeCalls = 0;
  for (const operation of ["readdir", "lstat", "mkdir", "copyFile", "chmod"] as const)
    t.mock.method(fs, operation, () => { nativeCalls++; throw new Error("invalid lexical paths reached native I/O"); });
  try {
    for (const [from, to, pattern] of [[source, source, /roots must be disjoint/], [source, path.join(source, "nested"), /roots must be disjoint/],
      ["relative-source", target, /absolute paths/], [source, "relative-target", /absolute paths/],
      [outside, target, /current test TEMP/], [source, outside, /current test TEMP/]] as const)
      await assert.rejects(copyPlainFixture(from, to), pattern);
    assert.equal(nativeCalls, 0);
  } finally { t.mock.restoreAll(); }
});

for (const held of ["chmod", "lstat"] as const)
  test(`bounded plain copy: a failing sibling cannot settle the helper while another sibling's ${held} tail is held`, async t => {
    const { source, target } = await fixture(t), before = await tree(source);
    const files = before.filter(row => !row.directory).map(row => row.relative), [first, second] = files;
    const nativeCopy = fs.copyFile.bind(fs), nativeChmod = fs.chmod.bind(fs), nativeLstat = fs.lstat.bind(fs);
    const fourStarted = latch(), siblingHeld = latch(), failureObserved = latch(), releaseOthers = latch(), releaseTail = latch(), otherVerified = latch();
    const starts: string[] = [], verified = new Set<string>();
    const reason = Object.assign(new Error("Neutral independent sibling failure"), { code: "EIO" });
    let settled = false;
    t.mock.method(fs, "copyFile", async (...args: Parameters<typeof fs.copyFile>) => {
      const relative = path.relative(source, String(args[0]));
      starts.push(relative); if (starts.length === 4) fourStarted.release();
      if (relative === first) {
        await fourStarted.promise; await siblingHeld.promise;
        failureObserved.release(); throw reason;
      }
      if (relative !== second) await releaseOthers.promise;
      return nativeCopy(...args);
    });
    t.mock.method(fs, "chmod", async (...args: Parameters<typeof fs.chmod>) => {
      if (args[0] === path.join(target, second) && held === "chmod") {
        siblingHeld.release(); await releaseTail.promise;
      }
      return nativeChmod(...args);
    });
    t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
      const filename = String(args[0]);
      if (filename === path.join(target, second) && held === "lstat") {
        siblingHeld.release(); await releaseTail.promise;
      }
      const result = await nativeLstat(...args), relative = path.relative(target, filename);
      if (under(target, filename) && files.includes(relative)) {
        verified.add(relative);
        if (files.slice(2, 4).every(file => verified.has(file))) otherVerified.release();
      }
      return result;
    });
    const tracked = trackAsyncMocks();
    const copied = outcomeOf(copyPlainFixture(source, target)).then(result => { settled = true; return result; });
    let result: Awaited<typeof copied>;
    try {
      await within(failureObserved.promise, "failure while the independent tail is held");
      await new Promise<void>(resolve => setImmediate(resolve));
      releaseOthers.release();
      await within(otherVerified.promise, "the other two successful full pipelines");
      await new Promise<void>(resolve => setImmediate(resolve));
      assert.equal(settled, false, "copyFile-only joins or early rejection cannot pass this held-tail condition");
      assert.equal(verified.has(second), false, "the held tail has not yet reached its original final metadata check");
      assert.ok(tracked.size > 0, "the held mock step remains tracked until its native tail completes");
      assert.deepEqual(starts, files.slice(0, 4), "failure forbids a fifth admission");
      releaseTail.release(); result = await copied;
    } finally {
      for (const gate of [fourStarted, siblingHeld, failureObserved, releaseOthers, releaseTail, otherVerified]) gate.release();
      await copied; await tracked.drain(); tracked.restore(); t.mock.restoreAll();
    }
    assert.equal(result.ok, false); assert.ok("reason" in result); assert.equal(result.reason, reason);
    assert.equal(verified.has(second), true, "the helper's failure is delivered only after the held complete tail has finished");
    assert.deepEqual(starts, files.slice(0, 4));
    assert.deepEqual(stableSource(await tree(source)), stableSource(before));
  });

test("bounded plain copy: two deterministic failures retain the first observed original reason, not serial file-order priority", async t => {
  const { source, target } = await fixture(t), before = await tree(source);
  const files = before.filter(row => !row.directory).map(row => row.relative), [first, second] = files;
  const nativeCopy = fs.copyFile.bind(fs), nativeLstat = fs.lstat.bind(fs);
  const fourStarted = latch(), firstFailureObserved = latch(), secondFailureObserved = latch(), releaseSecondFailure = latch(), releaseSuccess = latch();
  const starts: string[] = [], order: string[] = [], verified = new Set<string>();
  const firstReason = Object.assign(new Error("Neutral second-file failure observed first"), { code: "EIO" });
  const secondReason = Object.assign(new Error("Neutral first-file failure observed second"), { code: "EACCES" });
  let settled = false;
  t.mock.method(fs, "copyFile", async (...args: Parameters<typeof fs.copyFile>) => {
    const relative = path.relative(source, String(args[0]));
    starts.push(relative); if (starts.length === 4) fourStarted.release();
    if (relative === second) {
      await fourStarted.promise;
      order.push("second-file-fails-first"); firstFailureObserved.release(); throw firstReason;
    }
    if (relative === first) {
      await releaseSecondFailure.promise;
      order.push("first-file-fails-second"); secondFailureObserved.release(); throw secondReason;
    }
    await releaseSuccess.promise;
    return nativeCopy(...args);
  });
  t.mock.method(fs, "lstat", async (...args: Parameters<typeof fs.lstat>) => {
    const filename = String(args[0]), result = await nativeLstat(...args), relative = path.relative(target, filename);
    if (under(target, filename) && files.includes(relative)) verified.add(relative);
    return result;
  });
  const tracked = trackAsyncMocks();
  const copied = outcomeOf(copyPlainFixture(source, target)).then(result => { settled = true; return result; });
  let result: Awaited<typeof copied>;
  try {
    await within(firstFailureObserved.promise, "the second file's first observed failure");
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false); assert.deepEqual(starts, files.slice(0, 4));
    releaseSecondFailure.release();
    await within(secondFailureObserved.promise, "the first file's later failure");
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(settled, false, "the two independently held successful native pipelines must still drain");
    assert.deepEqual(order, ["second-file-fails-first", "first-file-fails-second"]);
    releaseSuccess.release(); result = await copied;
  } finally {
    for (const gate of [fourStarted, firstFailureObserved, secondFailureObserved, releaseSecondFailure, releaseSuccess]) gate.release();
    await copied; await tracked.drain(); tracked.restore(); t.mock.restoreAll();
  }
  assert.equal(result.ok, false); assert.ok("reason" in result); assert.equal(result.reason, firstReason);
  assert.notEqual(result.reason, secondReason);
  assert.deepEqual([...verified].sort(), files.slice(2, 4).sort());
  assert.deepEqual(starts, files.slice(0, 4), "no retry, serial-priority reconciliation or later file dispatch");
  assert.deepEqual(stableSource(await tree(source)), stableSource(before));
});
