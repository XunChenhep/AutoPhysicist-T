// Actual Windows rename behavior, without fabricated errors/successes or altered store retries.
import assert from "node:assert/strict";
import fsCallbacks, { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const OLD = Buffer.from("SYNTHETIC STORE FIXTURE - NOT RESEARCH\nold UTF-8 bytes: 原字节\n");
const NEW = Buffer.from("SYNTHETIC STORE FIXTURE - NOT RESEARCH\nnew UTF-8 bytes: 新字节\n");
const WINDOWS = { skip: process.platform !== "win32" && "Requires actual Windows target-open replacement semantics" };
interface RenameAttempt {
  args: Parameters<typeof fs.rename>;
  freshChecks: string[];
  outcome?: "ok" | "error";
  error?: unknown;
}

function components(filename: string): string[] {
  const filesystemRoot = path.parse(filename).root;
  const names = path.relative(filesystemRoot, filename).split(path.sep).filter(Boolean);
  const result = [filesystemRoot];
  for (const name of names) result.push(path.join(result[result.length - 1], name));
  return result;
}

function observe(t: TestContext, target: string) {
  const attempts: RenameAttempt[] = [], checked: string[] = [], unlinked: string[] = [];
  const rename = fs.rename, lstat = fsCallbacks.lstat, unlink = fs.unlink;
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    if ((args[1] as { bigint?: unknown } | undefined)?.bigint === true) checked.push(String(args[0]));
    return Reflect.apply(lstat, fsCallbacks, args); // Original callback/options, exactly one native invocation.
  });
  t.mock.method(fs, "rename", (...args: Parameters<typeof fs.rename>) => {
    if (args[1] !== target) return Reflect.apply(rename, fs, args);
    const event: RenameAttempt = { args: [...args], freshChecks: checked.splice(0) };
    attempts.push(event);
    const pending: Promise<void> = Reflect.apply(rename, fs, args);
    // Side observation only: the caller receives the original Promise and original rejection object.
    void pending.then(() => { event.outcome = "ok"; }, error => { event.outcome = "error"; event.error = error; });
    return pending;
  });
  t.mock.method(fs, "unlink", (...args: Parameters<typeof fs.unlink>) => {
    unlinked.push(String(args[0]));
    return Reflect.apply(unlink, fs, args);
  });
  return { attempts, unlinked };
}

function assertFresh(event: RenameAttempt, target: string, onlyReplacementWalk: boolean): void {
  const source = String(event.args[0]);
  assert.equal(event.args[1], target);
  assert.equal(path.dirname(source), path.dirname(target));
  assert.match(path.basename(source), /^\.meta\.json\.[0-9a-f-]{36}\.tmp$/);
  const expected = [...new Set([...components(source), ...components(target)])];
  assert.deepEqual(event.freshChecks.slice(-expected.length), expected, "every rename follows a newly dispatched full source/target path walk");
  if (onlyReplacementWalk) assert.deepEqual(event.freshChecks, expected, "each retry really rechecks every ancestor and both leaves exactly once");
}

async function callbackReader(filename: string): Promise<{ close: () => Promise<void> }> {
  const fd = await new Promise<number>((resolve, reject) => fsCallbacks.open(filename, "r", (error, value) => error ? reject(error) : resolve(value)));
  return { close: () => new Promise<void>((resolve, reject) => fsCallbacks.close(fd, error => error ? reject(error) : resolve())) };
}

for (const reader of ["promise", "callback"] as const) test(`Windows native store: ${reader} target reader exhausts all 8 rename attempts; old bytes/identity survive, close then next write succeeds`, WINDOWS, async t => {
  const root = await tempDirectory(t), target = path.join(root, "meta.json");
  await fs.writeFile(target, OLD);
  const identity = await fs.lstat(target, { bigint: true });
  const observed = observe(t, target);
  let writes = 0;
  const store = new FileRunStore(root, { beforeWrite(relative, mutation) {
    if (relative === "meta.json" && mutation === "write") writes++;
  } });
  const held = reader === "promise" ? await fs.open(target, "r") : await callbackReader(target);
  let closed = false;
  try {
    await assert.rejects(store.writeText("meta.json", NEW), error => {
      assert.ok(error instanceof StorageIoError);
      assert.equal(error.operation, "write");
      assert.equal(error.relativePath, "meta.json");
      assert.equal(error.code, "EPERM");
      assert.equal(observed.attempts.length, 8, "the unchanged store exhausts exactly its existing native rename attempts");
      assert.equal(error.cause, observed.attempts[7].error, "the terminal actual native rejection is preserved as the whole-write cause");
      return true;
    });
    assert.equal(writes, 1, "8 internal rename failures are one failed producer write, not 8 producer attempts");
    const firstSource = observed.attempts[0].args[0];
    for (const [index, event] of observed.attempts.entries()) {
      assertFresh(event, target, index > 0);
      assert.equal(event.args[0], firstSource, "every retry uses the same already-written temporary file");
      assert.equal(event.outcome, "error");
      assert.ok(event.error instanceof Error);
      const native = event.error as NodeJS.ErrnoException & { path?: string; dest?: string };
      assert.equal(native.code, "EPERM");
      assert.equal(native.errno, -4048);
      assert.equal(native.syscall, "rename");
      assert.equal(native.path, event.args[0]);
      assert.equal(native.dest, target);
    }
    assert.deepEqual(await fs.readFile(target), OLD);
    const retained = await fs.lstat(target, { bigint: true });
    assert.equal(retained.dev, identity.dev);
    assert.equal(retained.ino, identity.ino, "the original destination was neither unlinked nor replaced on failure");
    assert.deepEqual(observed.unlinked, [String(firstSource)], "only the failed write's own temporary file was removed");
    assert.deepEqual(await fs.readdir(root), ["meta.json"]);

    await held.close(); closed = true;
    await store.writeText("meta.json", NEW);
    assert.equal(writes, 2);
    assert.equal(observed.attempts.length, 9);
    assertFresh(observed.attempts[8], target, false);
    assert.equal(observed.attempts[8].outcome, "ok", "the next producer write succeeds through the actual native rename after close");
    assert.notEqual(observed.attempts[8].args[0], firstSource, "the next write owns a freshly written temporary file");
    assert.deepEqual(await fs.readFile(target), NEW);
    assert.equal(observed.unlinked.includes(target), false, "replacement never unlinks the destination to force success");
    assert.deepEqual(await fs.readdir(root), ["meta.json"]);
  } finally { if (!closed) await held.close(); }
});

test("Windows native store: holding the actual closed-writer temporary source open does not deny replacement of an unheld target", WINDOWS, async t => {
  const root = await tempDirectory(t), target = path.join(root, "meta.json");
  await fs.writeFile(target, OLD);
  const identity = await fs.lstat(target, { bigint: true }), observed = observe(t, target);
  let source: FileHandle | undefined, sourcePath = "", writes = 0;
  const store = new FileRunStore(root, { beforeWrite: async (relative, mutation) => {
    if (relative !== "meta.json" || mutation !== "write") return;
    writes++;
    const temporary = (await fs.readdir(root)).filter(name => /^\.meta\.json\.[0-9a-f-]{36}\.tmp$/.test(name));
    assert.equal(temporary.length, 1, "the original store wrote exactly one real temporary file");
    sourcePath = path.join(root, temporary[0]);
    source = await fs.open(sourcePath, "r"); // After the store's own writer closed, not a substituted producer.
  } });
  try {
    await store.writeText("meta.json", NEW);
    assert.ok(source);
    assert.equal(writes, 1);
    assert.equal(observed.attempts.length, 1);
    assertFresh(observed.attempts[0], target, false);
    assert.equal(observed.attempts[0].args[0], sourcePath);
    assert.equal(observed.attempts[0].outcome, "ok");
    assert.deepEqual(await source.readFile(), NEW, "the actual source reader still names the renamed file's complete bytes");
    assert.deepEqual(await fs.readFile(target), NEW);
    const sourceIdentity = await source.stat({ bigint: true }), replaced = await fs.lstat(target, { bigint: true });
    assert.equal(sourceIdentity.dev, replaced.dev);
    assert.equal(sourceIdentity.ino, replaced.ino);
    assert.notEqual(replaced.ino, identity.ino);
    assert.deepEqual(observed.unlinked, []);
    assert.deepEqual(await fs.readdir(root), ["meta.json"]);
  } finally { await source?.close(); }
});
