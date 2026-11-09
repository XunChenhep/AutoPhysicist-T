// Real filesystem regressions for bounded pure lexical plans; all native facts remain fresh.
import assert from "node:assert/strict";
import fsCallbacks, { promises as fs, type BigIntStats } from "node:fs";
import path from "node:path";
import test from "node:test";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { tempDirectory } from "./helpers/taskFixture.js";

type NativeLstat = (...args: unknown[]) => void;
type Callback = (error: NodeJS.ErrnoException | null, info?: BigIntStats) => void;
function oldComponents(root: string, relative: string): string[] {
  const filesystemRoot = path.parse(root).root;
  const parts = [...path.relative(filesystemRoot, root).split(path.sep).filter(Boolean), ...relative.split("/")];
  const components = [filesystemRoot];
  for (const part of parts) components.push(path.join(components[components.length - 1], part));
  return components;
}

test("bounded lexical plans: warm hits keep exact native dispatch/all-settle/first-error identity, fresh DTO and structural bound", async t => {
  const directory = await tempDirectory(t), root = path.join(directory, "task");
  const paths = ["first/x.txt", "second/y.txt", "first/x.txt"];
  await fs.mkdir(path.join(root, "first"), { recursive: true });
  await fs.mkdir(path.join(root, "second"));
  await fs.writeFile(path.join(root, paths[0]), "A");
  await fs.writeFile(path.join(root, paths[1]), "BB");
  const store = new FileRunStore(root), native = fsCallbacks.lstat.bind(fsCallbacks) as unknown as NativeLstat;
  const dispatched: string[] = [], completed: string[] = [];
  const first = path.join(root, "first"), second = path.join(root, "second");
  let errors: { first: NodeJS.ErrnoException; second: NodeJS.ErrnoException } | null = null;
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    if ((args[1] as { bigint?: unknown } | undefined)?.bigint !== true) { native(...args); return; }
    const filename = path.resolve(String(args[0])), callback = args.at(-1) as Callback;
    dispatched.push(filename);
    // Explicit synthetic callback errors, as in existing callback-batch regressions. All other calls are native.
    if (errors && filename === first) {
      const failure = errors.first;
      setImmediate(() => { completed.push("first"); callback(failure); }); return;
    }
    if (errors && filename === second) { completed.push("second"); callback(errors.second); return; }
    native(...args);
  });
  const expected = [...new Set(paths.flatMap(relative => oldComponents(root, relative)))];
  const warm = await store.statMany(paths);
  assert.deepEqual(dispatched, expected);
  assert.equal(warm.get(paths[0])?.size, 1);
  for (let round = 0; round < 2; round++) {
    errors = { first: Object.assign(new Error(`fresh first EIO ${round}`), { code: "EIO" }),
      second: Object.assign(new Error(`fresh second EACCES ${round}`), { code: "EACCES" }) };
    dispatched.length = 0; completed.length = 0;
    await assert.rejects(store.statMany(paths), error => error instanceof StorageIoError && error.cause === errors!.first && error.code === "EIO");
    assert.deepEqual(dispatched, expected, "even warmed plans dispatch every original distinct native seam, in order");
    assert.deepEqual(completed, ["second", "first"], "all settle before the first path's original error is selected");
  }
  errors = null;
  await fs.writeFile(path.join(root, paths[0]), "CHANGED");
  dispatched.length = 0;
  const changed = await store.fileStat(paths[0]);
  assert.equal(changed?.size, 7);
  assert.deepEqual(Object.keys(changed!).sort(), ["mtimeNs", "size"]);
  assert.deepEqual(dispatched, oldComponents(root, paths[0]));
  await fs.unlink(path.join(root, paths[0]));
  assert.equal(await store.fileStat(paths[0]), null);
  // White-box STRUCTURAL bound only, not a new public API or a substitute for native freshness assertions above.
  await store.statMany(Array.from({ length: 257 }, (_, index) => `missing/${index}.txt`));
  const memo = (store as unknown as { pathPlans: Map<string, { parts: readonly string[]; components: readonly string[] }> }).pathPlans;
  assert.equal(memo.size, 256);
  for (const [key, plan] of memo) {
    assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.parts) && Object.isFrozen(plan.components));
    assert.ok(key.length + [...plan.parts, ...plan.components].reduce((sum, value) => sum + value.length, 0) <= 16_384);
    assert.deepEqual(Object.keys(plan).sort(), ["components", "parts"], "no FS fact/outcome/DTO/bytes can be retained in a plan");
  }
});

test("bounded lexical plans: a warmed leaf still observes a real replacement of a higher root ancestor and refuses read/write", async t => {
  const directory = await tempDirectory(t), high = path.join(directory, "high"), kept = path.join(directory, "kept");
  const root = path.join(high, "task"), outside = path.join(directory, "outside"), victim = path.join(outside, "task/data/a.txt");
  await fs.mkdir(path.join(root, "data"), { recursive: true });
  await fs.mkdir(path.dirname(victim), { recursive: true });
  await fs.writeFile(path.join(root, "data/a.txt"), "INSIDE"); await fs.writeFile(victim, "OUTSIDE");
  const store = new FileRunStore(root), native = fsCallbacks.lstat.bind(fsCallbacks) as unknown as NativeLstat;
  let observedLinks = 0;
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    if ((args[1] as { bigint?: unknown } | undefined)?.bigint !== true || path.resolve(String(args[0])) !== high) { native(...args); return; }
    const callback = args.at(-1) as Callback;
    native(...args.slice(0, -1), (error: NodeJS.ErrnoException | null, info?: BigIntStats) => {
      if (!error && info?.isSymbolicLink()) observedLinks++;
      callback(error, info);
    });
  });
  assert.equal(await store.readText("data/a.txt"), "INSIDE");
  assert.equal(await store.readText("data/a.txt"), "INSIDE", "warm the same lexical plan before the real change");
  await fs.rename(high, kept);
  let linked = false;
  try {
    await fs.symlink(outside, high, process.platform === "win32" ? "junction" : "dir"); linked = true;
    const refused = (error: unknown) => error instanceof StorageIoError && /Symbolic links and junctions/.test(error.message);
    await assert.rejects(store.readText("data/a.txt"), refused);
    await assert.rejects(store.writeText("data/a.txt", "MUST-NOT-ESCAPE"), refused);
    assert.equal(observedLinks, 2, "both warm hits receive the actual fresh native bigint reparse result");
    assert.equal(await fs.readFile(victim, "utf8"), "OUTSIDE");
    assert.equal(await fs.readFile(path.join(kept, "task/data/a.txt"), "utf8"), "INSIDE");
  } finally {
    if (linked) {
      assert.ok((await fs.lstat(high)).isSymbolicLink(), "only the exact newly owned link is removed nonrecursively");
      await fs.rm(high, { recursive: false, force: false }).catch(() => fs.unlink(high));
    }
    await fs.rename(kept, high);
  }
  assert.equal(await store.readText("data/a.txt"), "INSIDE", "a later read still makes fresh FS judgments after restoration");
});
