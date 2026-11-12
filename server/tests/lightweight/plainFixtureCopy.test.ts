// Owned, quiescent plain test fixtures only; this is not a hostile-writer snapshot contract.
import assert from "node:assert/strict";
import { promises as fs, type BigIntStats } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { copyPlainFixture } from "./helpers/plainFixtureCopy.js";
import { tempDirectory } from "./helpers/taskFixture.js";

interface DiskEntry {
  kind: "directory" | "file";
  bytes?: Buffer;
  mode: bigint;
  size: bigint;
  dev: bigint;
  ino: bigint;
  nlink: bigint;
}

async function diskTree(root: string): Promise<Map<string, DiskEntry>> {
  const entries = new Map<string, DiskEntry>();
  async function visit(relative: string): Promise<void> {
    const filename = relative ? path.join(root, relative) : root;
    const info = await fs.lstat(filename, { bigint: true });
    assert.ok(!info.isSymbolicLink() && (info.isDirectory() || info.isFile()), `${relative || "."} is plain`);
    for (const field of ["mode", "size", "dev", "ino", "nlink"] as const) assert.equal(typeof info[field], "bigint");
    entries.set(relative, { kind: info.isDirectory() ? "directory" : "file", mode: info.mode, size: info.size,
      dev: info.dev, ino: info.ino, nlink: info.nlink, ...(info.isFile() ? { bytes: await fs.readFile(filename) } : {}) });
    if (info.isDirectory()) for (const name of (await fs.readdir(filename)).sort()) await visit(relative ? path.join(relative, name) : name);
  }
  await visit("");
  return entries;
}

function contentOf(entries: Map<string, DiskEntry>) {
  return [...entries].map(([relative, entry]) => ({ relative, kind: entry.kind, mode: entry.mode, nlink: entry.nlink,
    ...(entry.kind === "file" ? { bytes: entry.bytes, size: entry.size } : {}) }));
}

function independent(one: Map<string, DiskEntry>, other: Map<string, DiskEntry>): void {
  for (const [relative, entry] of one) {
    const copied = other.get(relative);
    if (!copied) continue;
    assert.notDeepEqual([copied.dev, copied.ino], [entry.dev, entry.ino], `${relative || "."}: separate bigint identity`);
    if (entry.kind === "file") {
      assert.equal(entry.nlink, 1n, `${relative}: source has one link`);
      assert.equal(copied.nlink, 1n, `${relative}: copy has one link`);
    }
  }
}

async function missing(filename: string): Promise<void> {
  await assert.rejects(fs.lstat(filename), error => (error as NodeJS.ErrnoException).code === "ENOENT");
}

function noCpFallback(t: TestContext, source: string, targets: readonly string[]) {
  const native = fs.cp.bind(fs);
  const mocked = t.mock.method(fs, "cp", (...args: Parameters<typeof fs.cp>) => {
    if (args[0] === source && targets.includes(String(args[1]))) return Promise.reject(new Error("Fixture copy must not fall back to fs.cp"));
    return native(...args);
  });
  return { check: () => assert.equal(mocked.mock.callCount(), 0, "no fs.cp call or fallback"), restore: () => mocked.mock.restore() };
}

async function fullFixture(t: TestContext) {
  const directory = await tempDirectory(t), source = path.join(directory, "source"), a = path.join(directory, "copy-a"), b = path.join(directory, "copy-b");
  for (const relative of ["", "empty", "nested", path.join("nested", "deep-empty"), "研究 内容"])
    await fs.mkdir(relative ? path.join(source, relative) : source, { mode: relative === "empty" ? 0o700 : 0o750 });
  await fs.writeFile(path.join(source, "payload.txt"), "AAAA\r\n");
  await fs.writeFile(path.join(source, "binary.bin"), Buffer.from([0, 255, 1, 0, 127, 128, 254]));
  await fs.writeFile(path.join(source, "zero.bin"), Buffer.alloc(0));
  await fs.writeFile(path.join(source, "nested", "remove.txt"), "kept in the first copy\n");
  await fs.writeFile(path.join(source, "研究 内容", "结果 α.txt"), "物理与 AI\r\nα β 🧪\n");
  await fs.chmod(path.join(source, "payload.txt"), 0o600);
  await fs.chmod(path.join(source, "binary.bin"), 0o640);
  await fs.chmod(path.join(source, "zero.bin"), 0o644);
  return { directory, source, a, b };
}

test("plain fixture copy: complete live tree, empty directories, zero/binary/UTF8 bytes and independent A/B/source modes and bigint identities", async t => {
  const { source, a, b } = await fullFixture(t), before = await diskTree(source), fallback = noCpFallback(t, source, [a, b]);
  await copyPlainFixture(source, a);
  await copyPlainFixture(source, b);
  fallback.check();
  const first = await diskTree(a), second = await diskTree(b);
  assert.deepEqual(contentOf(first), contentOf(before));
  assert.deepEqual(contentOf(second), contentOf(before));
  independent(before, first); independent(before, second); independent(first, second);
  assert.deepEqual(await fs.readdir(path.join(a, "empty")), []);
  assert.deepEqual(await fs.readdir(path.join(b, "nested", "deep-empty")), []);
  assert.equal(first.get("zero.bin")?.bytes?.length, 0);
  assert.deepEqual(first.get("binary.bin")?.bytes, Buffer.from([0, 255, 1, 0, 127, 128, 254]));
  assert.equal(second.get(path.join("研究 内容", "结果 α.txt"))?.bytes?.toString("utf8"), "物理与 AI\r\nα β 🧪\n");

  await fs.writeFile(path.join(a, "payload.txt"), "ONLY A\n");
  await fs.chmod(path.join(a, "payload.txt"), 0o400);
  await fs.unlink(path.join(a, "zero.bin"));
  await fs.mkdir(path.join(a, "a-only"));
  assert.notEqual((await fs.lstat(path.join(a, "payload.txt"), { bigint: true })).mode, first.get("payload.txt")?.mode);
  assert.deepEqual(await diskTree(source), before, "A byte/mode/deletion/directory changes cannot reach source");
  assert.deepEqual(await diskTree(b), second, "A changes cannot reach B");
  const firstChanged = await diskTree(a);
  await fs.writeFile(path.join(b, "binary.bin"), Buffer.from([255, 0, 255]));
  await fs.chmod(path.join(b, "binary.bin"), 0o400);
  assert.deepEqual(await diskTree(source), before, "B byte/mode changes cannot reach source");
  assert.deepEqual(await diskTree(a), firstChanged, "B changes cannot reach A");
});

test("plain fixture copy: an entirely empty source still publishes an independent empty directory", async t => {
  const directory = await tempDirectory(t), source = path.join(directory, "empty-source"), target = path.join(directory, "empty-copy");
  await fs.mkdir(source, { mode: 0o700 });
  const fallback = noCpFallback(t, source, [target]);
  await copyPlainFixture(source, target);
  fallback.check();
  assert.deepEqual(await fs.readdir(target), []);
  const original = await diskTree(source), copied = await diskTree(target);
  assert.deepEqual(contentOf(copied), contentOf(original));
  independent(original, copied);
});

test("plain fixture copy: requested readonly root/nested/empty directory modes are retained as actually reported after all bytes are copied", async t => {
  const directory = await tempDirectory(t), source = path.join(directory, "source"), a = path.join(directory, "copy-a"), b = path.join(directory, "copy-b");
  const relatives = ["", "readonly", path.join("readonly", "empty")];
  for (const relative of relatives) await fs.mkdir(relative ? path.join(source, relative) : source, { mode: 0o750 });
  await fs.writeFile(path.join(source, "readonly", "内容.bin"), Buffer.from([0, 255, 4, 0, 5]));
  try {
    for (const relative of [...relatives].reverse()) await fs.chmod(relative ? path.join(source, relative) : source, 0o500);
    const before = await diskTree(source), fallback = noCpFallback(t, source, [a, b]);
    await copyPlainFixture(source, a);
    await copyPlainFixture(source, b);
    fallback.check();
    const first = await diskTree(a), second = await diskTree(b);
    // Windows permissions are judged by native source lstat, not by pretending chmod implements POSIX mode bits.
    assert.deepEqual(contentOf(first), contentOf(before));
    assert.deepEqual(contentOf(second), contentOf(before));
    independent(before, first); independent(before, second); independent(first, second);
    assert.deepEqual(await diskTree(source), before);
  } finally {
    // Only these owned fixture directories: restore traversal/write modes before the existing TEMP cleanup.
    for (const root of [source, a, b]) for (const relative of relatives)
      await fs.chmod(relative ? path.join(root, relative) : root, 0o750).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      });
  }
});

test("plain fixture copy: the second copy freshly observes a same-size in-place source edit and added/deleted files and directories", async t => {
  const { source, a, b } = await fullFixture(t), original = await diskTree(source), fallback = noCpFallback(t, source, [a, b]);
  await copyPlainFixture(source, a);
  const first = await diskTree(a);
  await fs.writeFile(path.join(source, "payload.txt"), "BBBB\r\n");
  await fs.unlink(path.join(source, "nested", "remove.txt"));
  await fs.rmdir(path.join(source, "nested", "deep-empty"));
  await fs.mkdir(path.join(source, "新增空目录"), { mode: 0o700 });
  await fs.writeFile(path.join(source, "新增.txt"), "fresh live bytes\n");
  const changed = await diskTree(source), oldPayload = original.get("payload.txt")!, newPayload = changed.get("payload.txt")!;
  assert.equal(newPayload.size, oldPayload.size);
  assert.deepEqual([newPayload.dev, newPayload.ino], [oldPayload.dev, oldPayload.ino], "the edit really is in place, not a new inode");
  assert.notDeepEqual(newPayload.bytes, oldPayload.bytes);
  await copyPlainFixture(source, b);
  fallback.check();
  const second = await diskTree(b);
  assert.deepEqual(contentOf(second), contentOf(changed));
  assert.deepEqual(await diskTree(a), first, "the first copy retains its original bytes, modes and identities");
  assert.deepEqual(first.get("payload.txt")?.bytes, Buffer.from("AAAA\r\n"));
  assert.deepEqual(second.get("payload.txt")?.bytes, Buffer.from("BBBB\r\n"));
  await missing(path.join(b, "nested", "remove.txt"));
  await missing(path.join(b, "nested", "deep-empty"));
  assert.deepEqual(await fs.readdir(path.join(b, "新增空目录")), []);
  independent(changed, second); independent(first, second);
});

test("plain fixture copy: an existing target is refused without merging or replacing either tree", async t => {
  const { source, a } = await fullFixture(t);
  await fs.mkdir(a);
  await fs.writeFile(path.join(a, "target-sentinel.bin"), Buffer.from([9, 0, 8, 255]));
  const beforeSource = await diskTree(source), beforeTarget = await diskTree(a), fallback = noCpFallback(t, source, [a]);
  await assert.rejects(copyPlainFixture(source, a), error => (error as NodeJS.ErrnoException).code === "EEXIST");
  fallback.check();
  assert.deepEqual(await diskTree(source), beforeSource);
  assert.deepEqual(await diskTree(a), beforeTarget);
});

test("plain fixture copy: equal/nested roots, relative paths, unowned TEMP paths and paths outside current TEMP are refused before publication", async t => {
  const { directory, source, a } = await fullFixture(t), before = await diskTree(source);
  for (const [from, to] of [[source, source], [source, path.join(source, "new-copy")], [path.join(source, "nested"), source]])
    await assert.rejects(copyPlainFixture(from, to), /roots must be disjoint/);
  await assert.rejects(copyPlainFixture("relative-source", a), /absolute paths/);
  await assert.rejects(copyPlainFixture(source, "relative-target"), /absolute paths/);
  const unowned = path.join(os.tmpdir(), `not-a-fixture-${path.basename(directory)}`);
  const outside = path.join(path.dirname(path.resolve(os.tmpdir())), `outside-${path.basename(directory)}`);
  await missing(unowned); await missing(outside);
  // Keep this regression safe if the ownership check is removed: exact outside roots may never be created or visited.
  const nativeMkdir = fs.mkdir.bind(fs), nativeReaddir = fs.readdir.bind(fs);
  const mkdir = t.mock.method(fs, "mkdir", (...args: Parameters<typeof fs.mkdir>) => {
    assert.ok(args[0] !== outside && args[0] !== unowned, "outside target must never be created");
    return nativeMkdir(...args);
  });
  const readdir = t.mock.method(fs, "readdir", (...args: Parameters<typeof fs.readdir>) => {
    assert.ok(args[0] !== outside && args[0] !== unowned, "outside source must never be visited");
    return nativeReaddir(...args);
  });
  try {
    for (const rejected of [unowned, outside]) {
      await assert.rejects(copyPlainFixture(rejected, a), /limited to the current test TEMP/);
      await assert.rejects(copyPlainFixture(source, rejected), /limited to the current test TEMP/);
    }
  } finally { mkdir.mock.restore(); readdir.mock.restore(); }
  await missing(a); await missing(unowned); await missing(outside);
  assert.deepEqual(await diskTree(source), before);
});

for (const location of ["source-ancestor", "target-ancestor", "internal-directory"] as const)
  test(`plain fixture copy: ${location} symlink/junction is refused and external sentinel bytes/mode/identity stay unchanged`, async t => {
    const { directory, source, a } = await fullFixture(t), outside = await tempDirectory(t), external = path.join(outside, "external");
    await fs.mkdir(external);
    await fs.writeFile(path.join(external, "sentinel.bin"), Buffer.from([5, 0, 255, 4]));
    await fs.mkdir(path.join(external, "source"));
    await fs.writeFile(path.join(external, "source", "payload.txt"), "external source must stay untouched\n");
    const before = await diskTree(external), link = location === "internal-directory" ? path.join(source, "linked") : path.join(directory, "linked");
    await fs.symlink(external, link, process.platform === "win32" ? "junction" : "dir");
    try {
      const from = location === "source-ancestor" ? path.join(link, "source") : source;
      const to = location === "target-ancestor" ? path.join(link, "copy") : a;
      const fallback = noCpFallback(t, from, [to]);
      await assert.rejects(copyPlainFixture(from, to), /plain directory|links and junctions are forbidden/);
      fallback.check();
      await missing(a);
      assert.deepEqual(await diskTree(external), before);
    } finally { await fs.unlink(link); }
  });

test("plain fixture copy: an internal file symlink is refused without changing its external target", async t => {
  const { source, a } = await fullFixture(t), outside = await tempDirectory(t), sentinel = path.join(outside, "sentinel.bin");
  await fs.writeFile(sentinel, Buffer.from([1, 0, 2, 255]));
  const before = await diskTree(outside), link = path.join(source, "linked-file.bin");
  try { await fs.symlink(sentinel, link, "file"); }
  catch (error) {
    if (process.platform === "win32" && ["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      t.skip("Windows did not permit an actual file symlink; directory junction cases remain exercised"); return;
    }
    throw error;
  }
  try {
    await assert.rejects(copyPlainFixture(source, a), /links and junctions are forbidden/);
    await missing(a);
    assert.deepEqual(await diskTree(outside), before);
  } finally { await fs.unlink(link); }
});

test("plain fixture copy: an actual nlink=2 file is refused before publication and its external sentinel stays unchanged", async t => {
  const { source, a } = await fullFixture(t), outside = await tempDirectory(t), sentinel = path.join(outside, "sentinel.bin");
  await fs.writeFile(sentinel, Buffer.from([7, 0, 255, 6]));
  const linked = path.join(source, "hard-linked.bin");
  await fs.link(sentinel, linked);
  const before = await diskTree(outside), original = await fs.lstat(sentinel, { bigint: true }), alias = await fs.lstat(linked, { bigint: true });
  assert.equal(original.nlink, 2n); assert.equal(alias.nlink, 2n);
  assert.deepEqual([alias.dev, alias.ino], [original.dev, original.ino]);
  const fallback = noCpFallback(t, source, [a]);
  await assert.rejects(copyPlainFixture(source, a), /plain unlinked file or directory/);
  fallback.check();
  await missing(a);
  assert.deepEqual(await diskTree(outside), before);
  assert.equal((await fs.lstat(linked, { bigint: true })).nlink, 2n);
});

const ioFailures = [
  { operation: "readdir", point: "source-root" },
  { operation: "lstat", point: "source-root" },
  { operation: "lstat", point: "source-file" },
  { operation: "mkdir", point: "target-root" },
  { operation: "copyFile", point: "source-file" },
  { operation: "chmod", point: "target-file" },
  { operation: "lstat", point: "target-file" },
  { operation: "chmod", point: "target-root" },
] as const;

for (const injected of ioFailures) test(`plain fixture copy: ${injected.operation} EIO at ${injected.point} propagates the original object without fs.cp fallback`, async t => {
  const directory = await tempDirectory(t), source = path.join(directory, "source"), target = path.join(directory, "copy");
  await fs.mkdir(source);
  const sourceFile = path.join(source, "payload.bin"), targetFile = path.join(target, "payload.bin");
  await fs.writeFile(sourceFile, Buffer.from([3, 0, 255, 2]));
  const before = await diskTree(source), filename = injected.point === "source-root" ? source : injected.point === "target-root" ? target
    : injected.point === "source-file" ? sourceFile : targetFile;
  const failure = Object.assign(new Error(`Actual injected ${injected.operation} EIO`), { code: "EIO", syscall: injected.operation, path: filename });
  const native = fs[injected.operation];
  let hits = 0;
  const mocked = t.mock.method(fs, injected.operation, (...args: unknown[]) => {
    if (args[0] === filename && (injected.operation !== "copyFile" || args[1] === targetFile)) { hits++; return Promise.reject(failure); }
    return Reflect.apply(native, fs, args);
  });
  const fallback = noCpFallback(t, source, [target]);
  try {
    await assert.rejects(copyPlainFixture(source, target), error => error === failure);
    assert.equal(hits, 1, "the exact native path failed once, without retries");
    fallback.check();
  } finally { mocked.mock.restore(); fallback.restore(); }
  assert.deepEqual(await diskTree(source), before, "the original tree is never changed by a failed copy");
  if (injected.operation === "readdir" || injected.operation === "mkdir" || injected.operation === "lstat" && injected.point !== "target-file") await missing(target);
  else if (injected.operation === "copyFile") {
    assert.deepEqual(await fs.readdir(target), []);
    await missing(targetFile);
  }
  else {
    const copy: BigIntStats = await fs.lstat(targetFile, { bigint: true });
    assert.equal(copy.nlink, 1n);
    assert.notDeepEqual([copy.dev, copy.ino], [before.get("payload.bin")!.dev, before.get("payload.bin")!.ino]);
    assert.deepEqual(await fs.readFile(targetFile), before.get("payload.bin")?.bytes, "partial independent copy retains the actual copied bytes");
  }
});
