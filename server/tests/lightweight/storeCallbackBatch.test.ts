// Callback batch regressions. Actual temporary filesystem; no task/engine state or scientific fixture.
import assert from "node:assert/strict";
import fsCallbacks, { promises as fs, type BigIntStats } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { tempDirectory } from "./helpers/taskFixture.js";

type Callback = (error: NodeJS.ErrnoException | null, stats?: BigIntStats) => void;
type NativeLstat = (...args: unknown[]) => void;
const nativeLstat = () => fsCallbacks.lstat.bind(fsCallbacks) as unknown as NativeLstat;
const callbackOf = (args: unknown[]) => args[args.length - 1] as Callback;
const filenameOf = (args: unknown[]) => path.resolve(String(args[0]));

async function fixture(t: TestContext) {
  const directory = await tempDirectory(t), root = path.join(directory, "callback-batch-task");
  await fs.mkdir(path.join(root, "data"), { recursive: true });
  await fs.writeFile(path.join(root, "data", "a.txt"), "A");
  await fs.writeFile(path.join(root, "data", "b.txt"), "BB");
  return { directory, root, store: new FileRunStore(root) };
}

test("callback inspect: per-batch cross-path dedup, bigint stats and next-invocation freshness", async t => {
  const { root, store } = await fixture(t), original = nativeLstat(), calls = new Map<string, number>();
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    const target = filenameOf(args), callback = callbackOf(args);
    calls.set(target, (calls.get(target) ?? 0) + 1);
    original(...args.slice(0, -1), (error: NodeJS.ErrnoException | null, stats: BigIntStats) => {
      if (!error && (args[1] as { bigint?: unknown } | undefined)?.bigint === true) { assert.equal(typeof stats.dev, "bigint"); assert.equal(typeof stats.ino, "bigint"); }
      callback(error, stats);
    });
  });
  const first = await store.statMany(["data/a.txt", "data/b.txt", "data/a.txt"]);
  assert.equal(first.get("data/a.txt")?.size, 1);
  assert.equal(first.get("data/b.txt")?.size, 2);
  for (const target of [root, path.join(root, "data"), path.join(root, "data/a.txt"), path.join(root, "data/b.txt")]) assert.equal(calls.get(target), 1);
  await fs.writeFile(path.join(root, "data/a.txt"), "changed bytes");
  assert.equal((await store.fileStat("data/a.txt"))?.size, 13);
  assert.equal(calls.get(root), 2, "root path facts are checked again");
  assert.equal(calls.get(path.join(root, "data/a.txt")), 2, "leaf path facts are checked again");
  await fs.unlink(path.join(root, "data/a.txt"));
  assert.equal(await store.fileStat("data/a.txt"), null, "a later disappearance is observed");
  assert.equal(calls.get(path.join(root, "data/a.txt")), 3);
});

test("callback inspect: asynchronous errors settle out of order but first path wins; all components still dispatched", async t => {
  const { root, store } = await fixture(t), original = nativeLstat(), invoked = new Set<string>(), completed: string[] = [];
  const first = path.join(root, "first"), second = path.join(root, "second");
  const firstError = Object.assign(new Error("first actual injected lstat failure"), { code: "EIO", path: first, syscall: "lstat" });
  const secondError = Object.assign(new Error("second actual injected lstat failure"), { code: "EACCES", path: second, syscall: "lstat" });
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    const target = filenameOf(args), callback = callbackOf(args); invoked.add(target);
    if (target === first) { queueMicrotask(() => { completed.push("first"); callback(firstError); }); return; }
    if (target === second) { completed.push("second"); callback(secondError); return; }
    original(...args);
  });
  await assert.rejects(store.statMany(["first/x.txt", "second/y.txt"]), error => error instanceof StorageIoError && error.cause === firstError && error.code === "EIO");
  assert.deepEqual(completed, ["second", "first"], "completion order really differs from path order");
  assert.ok(invoked.has(path.join(root, "first/x.txt")) && invoked.has(path.join(root, "second/y.txt")), "a failure does not stop dispatch");
});

test("callback inspect: a synchronous native throw is a rejected component, not an aborted batch", async t => {
  const { root, store } = await fixture(t), original = nativeLstat(), invoked = new Set<string>();
  const first = path.join(root, "first"), failure = Object.assign(new Error("synchronous injected native failure"), { code: "EIO", path: first, syscall: "lstat" });
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    const target = filenameOf(args); invoked.add(target);
    if (target === first) throw failure;
    original(...args);
  });
  await assert.rejects(store.statMany(["first/x.txt", "data/b.txt"]), error => error instanceof StorageIoError && error.cause === failure);
  assert.ok(invoked.has(path.join(root, "first/x.txt")) && invoked.has(path.join(root, "data/b.txt")), "later native calls were not skipped");
});

test("callback inspect: overlapping batches do not share native outcomes or private completion counters", async t => {
  const { root, store } = await fixture(t), original = nativeLstat(), leaf = path.join(root, "data/a.txt");
  const waiting: (() => void)[] = [], calls = new Map<string, number>();
  let released = false, deadlineReached = false;
  const release = () => { released = true; for (const finish of waiting.splice(0)) finish(); };
  const deadline = setTimeout(() => { deadlineReached = true; release(); }, 5_000);
  t.after(() => { clearTimeout(deadline); release(); });
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    const target = filenameOf(args), callback = callbackOf(args); calls.set(target, (calls.get(target) ?? 0) + 1);
    if (target !== leaf) { original(...args); return; }
    original(...args.slice(0, -1), (error: NodeJS.ErrnoException | null, stats: BigIntStats) => {
      if (released) { callback(error, stats); return; }
      waiting.push(() => callback(error, stats));
      if (waiting.length === 2) release();
    });
  });
  const results = await Promise.all([store.fileStat("data/a.txt"), store.fileStat("data/a.txt")]);
  assert.equal(deadlineReached, false, "both fresh native callbacks reached the bounded overlap barrier");
  assert.deepEqual(results.map(result => result?.size), [1, 1]);
  assert.equal(calls.get(root), 2);
  assert.equal(calls.get(leaf), 2);
});

test("callback inspect: a later ancestor junction remains a real fresh failure, never a cached success", async t => {
  const { directory, root, store } = await fixture(t), outside = path.join(directory, "outside"), data = path.join(root, "data"), kept = path.join(root, "data-kept");
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "a.txt"), "OUTSIDE");
  assert.equal(await store.readText("data/a.txt"), "A");
  await fs.rename(data, kept);
  await fs.symlink(outside, data, process.platform === "win32" ? "junction" : "dir");
  try {
    await assert.rejects(store.readText("data/a.txt"), error => error instanceof StorageIoError && /Symbolic links and junctions/.test(error.message));
    assert.equal(await fs.readFile(path.join(outside, "a.txt"), "utf8"), "OUTSIDE");
  } finally {
    await fs.rm(data, { recursive: false, force: true }).catch(() => fs.unlink(data));
    await fs.rename(kept, data);
  }
});
