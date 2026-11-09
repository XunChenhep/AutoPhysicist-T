// SYNTHETIC STORAGE SAFETY FIXTURES ONLY. No author, provider, scientific task or old asset is used.
// The rename failures below are explicit fault seams, not claims of a real second-volume experiment.
import assert from "node:assert/strict";
import fsCallbacks, { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { CALL_ARTIFACT_STAGING_ROOT, FileRunStore, StorageIoError } from "../../src/lightweight/store.js";

const CALL = "call-11111111-1111-4111-8111-111111111111";
const REQUEST = `calls/${CALL}/request.md`;
const ORIGINAL = "SYNTHETIC original request\n";
const REPLACEMENT = "SYNTHETIC replacement request\n";
const originalFs = {
  mkdtemp: fs.mkdtemp.bind(fs), mkdir: fs.mkdir.bind(fs), lstat: fs.lstat.bind(fs),
  readFile: fs.readFile.bind(fs), readdir: fs.readdir.bind(fs), rename: fs.rename.bind(fs),
  rm: fs.rm.bind(fs), unlink: fs.unlink.bind(fs), writeFile: fs.writeFile.bind(fs),
  open: fs.open.bind(fs), link: fs.link.bind(fs), symlink: fs.symlink.bind(fs), utimes: fs.utimes.bind(fs),
};

async function fixture(t: TestContext) {
  const directory = await originalFs.mkdtemp(path.join(os.tmpdir(), "ap-lightweight-test-m142-adversarial-"));
  const root = path.join(directory, "task"), links: string[] = [];
  await originalFs.mkdir(root);
  t.after(async () => {
    // Assertions run with their seams intact. rm itself calls callback.lstat internally, so restore
    // only at cleanup, after the test has completed its zero-IO and failure-evidence assertions.
    t.mock.restoreAll();
    // All synthetic links are removed themselves before the plain temporary tree is removed.
    for (const link of links.reverse()) {
      const info = await originalFs.lstat(link).catch(error => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      });
      if (info?.isSymbolicLink()) await originalFs.unlink(link);
    }
    assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith("ap-lightweight-test-m142-adversarial-"));
    await originalFs.rm(directory, { recursive: true, force: true });
  });
  const absolute = (relative: string) => path.join(root, ...relative.split("/"));
  const makeDirectoryLink = async (target: string, link: string) => {
    await originalFs.symlink(target, link, process.platform === "win32" ? "junction" : "dir");
    links.push(link);
  };
  const seed = async () => {
    await originalFs.mkdir(path.dirname(absolute(REQUEST)), { recursive: true });
    await originalFs.writeFile(absolute(REQUEST), ORIGINAL, { flag: "wx" });
  };
  return { directory, root, absolute, seed, makeDirectoryLink, store: new FileRunStore(root) };
}

/** A rejected lexical path / early hook must not reach any of these filesystem entrypoints. */
function forbidIo(t: TestContext) {
  const calls: string[] = [];
  const fail = (name: string) => { calls.push(name); throw new Error(`Forbidden synthetic IO: ${name}`); };
  t.mock.method(fsCallbacks, "lstat", () => fail("callback.lstat"));
  for (const name of ["lstat", "stat", "realpath", "mkdir", "open", "rename", "copyFile", "writeFile", "unlink", "rm", "readdir"] as const)
    t.mock.method(fs, name, () => fail(name));
  return calls;
}

/** Install one deterministic seam immediately after the real staging handle has synced. */
function afterStagingSync(t: TestContext, action: (temporary: string) => Promise<void>) {
  let staging: string | null = null, invocations = 0;
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalFs.open(...args);
    const target = String(args[0]);
    if (args[1] === "wx" && path.basename(path.dirname(target)) === path.basename(CALL_ARTIFACT_STAGING_ROOT)) {
      staging = target;
      const sync = handle.sync.bind(handle);
      t.mock.method(handle, "sync", async () => { await sync(); invocations++; await action(target); });
    }
    return handle;
  });
  return { get staging() { return staging; }, get invocations() { return invocations; } };
}

/** Windows can refuse moving a directory containing an open write handle: intervene after its real close. */
function afterStagingClose(t: TestContext, action: (temporary: string) => Promise<void>) {
  let staging: string | null = null, invocations = 0;
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalFs.open(...args), target = String(args[0]);
    if (args[1] === "wx" && path.basename(path.dirname(target)) === path.basename(CALL_ARTIFACT_STAGING_ROOT)) {
      staging = target;
      const close = handle.close.bind(handle);
      t.mock.method(handle, "close", async () => { await close(); invocations++; await action(target); });
    }
    return handle;
  });
  return { get staging() { return staging; }, get invocations() { return invocations; } };
}

async function retainedFiles(root: string): Promise<string[]> {
  return (await originalFs.readdir(path.join(root, ...CALL_ARTIFACT_STAGING_ROOT.split("/"))).catch(error => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  })).sort();
}

test("call publication rejects noncanonical UUID, answer, ADS, aliases and traversal before any IO or hook", async t => {
  const { root } = await fixture(t);
  let hooks = 0;
  const store = new FileRunStore(root, { beforeWrite: () => { hooks++; } });
  const io = forbidIo(t);
  const invalid = [
    `calls/${CALL.toUpperCase()}/request.md`, "calls/call-1/request.md",
    "calls/call-11111111-1111-4111-8111-11111111111g/request.md",
    `calls/${CALL}/answer.txt`, `calls/${CALL}/partial-answer.txt`,
    `calls/${CALL}/meta.json:stream`, `calls/${CALL}/meta.json.`, `calls/${CALL}/meta.json `,
    `calls/${CALL}/../meta.json`, `calls//${CALL}/meta.json`, `calls/${CALL}/nested/meta.json`,
    `calls\\${CALL}\\request.md`, `Calls/${CALL}/meta.json`,
    `inherited/calls/${CALL}/meta.json`, `../calls/${CALL}/meta.json`,
    `/calls/${CALL}/meta.json`, `C:/calls/${CALL}/meta.json`, "", `calls/${CALL}/NUL`,
  ];
  for (const relative of invalid) {
    await assert.rejects(store.writeCallArtifact(relative, "not written"), relative);
    await assert.rejects(store.writeCallArtifactJson(relative, { synthetic: true }), `JSON ${relative}`);
  }
  assert.deepEqual(io, []);
  assert.equal(hooks, 0);
});

test("call publication awaits beforeWrite and a rejected hook leaves no filesystem observation or staging", async t => {
  const { root } = await fixture(t);
  const io = forbidIo(t), denied = Object.assign(new Error("SYNTHETIC read-only guard"), { code: "EACCES" });
  let release!: () => void, entered!: () => void;
  const entry = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const seen: string[] = [];
  const store = new FileRunStore(root, { beforeWrite: async (relative, mutation) => {
    seen.push(`${mutation}:${relative}`); entered(); await gate; throw denied;
  } });
  const result = assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), error =>
    error === denied || (error instanceof StorageIoError && error.cause === denied));
  await entry;
  assert.deepEqual(io, []);
  release();
  await result;
  assert.deepEqual(seen, [`write:${REQUEST}`]);
  assert.deepEqual(io, []);
});

test("the four canonical artifacts publish only final names inside calls and use a distinct same-task staging file", async t => {
  const { root, absolute } = await fixture(t);
  const hooks: string[] = [], renames: { from: string; to: string }[] = [];
  const store = new FileRunStore(root, { beforeWrite: relative => { hooks.push(relative); } });
  const expected = ["request.md", "inputs.json", "meta.json", "records-summary.md"];
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    const from = String(args[0]), to = String(args[1]);
    assert.equal(path.dirname(from), absolute(CALL_ARTIFACT_STAGING_ROOT));
    assert.match(path.basename(from), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/);
    assert.equal(path.dirname(to), absolute(`calls/${CALL}`));
    assert.ok((await originalFs.readdir(path.dirname(to))).every(name => expected.includes(name)), "no sibling temporary in calls");
    renames.push({ from, to });
    await originalFs.rename(...args);
  });
  for (const basename of expected) await store.writeCallArtifact(`calls/${CALL}/${basename}`, `SYNTHETIC ${basename}\n`);
  await store.writeCallArtifactJson(`calls/${CALL}/meta.json`, { synthetic: "replacement", ordinal: 2 });
  assert.deepEqual((await originalFs.readdir(absolute(`calls/${CALL}`))).sort(), expected.slice().sort());
  assert.equal(renames.length, 5);
  assert.equal(new Set(renames.map(item => item.from)).size, 5);
  assert.deepEqual(hooks, [...expected.map(name => `calls/${CALL}/${name}`), `calls/${CALL}/meta.json`]);
  assert.deepEqual(JSON.parse(await originalFs.readFile(absolute(`calls/${CALL}/meta.json`), "utf8")), { synthetic: "replacement", ordinal: 2 });
  assert.deepEqual(await retainedFiles(root), []);
});

test("the storage primitive preserves opaque Uint8Array bytes instead of imposing a scientific or JSON validator", async t => {
  const { absolute, store } = await fixture(t);
  const bytes = new Uint8Array([0, 255, 239, 187, 191, 13, 10, 123, 128]);
  await store.writeCallArtifact(`calls/${CALL}/inputs.json`, bytes);
  assert.deepEqual(await originalFs.readFile(absolute(`calls/${CALL}/inputs.json`)), Buffer.from(bytes));
});

test("call publication refuses a destination directory and keeps its existing contents", async t => {
  const { absolute, store } = await fixture(t);
  await originalFs.mkdir(absolute(REQUEST), { recursive: true });
  await originalFs.writeFile(path.join(absolute(REQUEST), "marker.txt"), ORIGINAL);
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(await originalFs.readFile(path.join(absolute(REQUEST), "marker.txt"), "utf8"), ORIGINAL);
});

test("an existing hard-linked destination is refused without changing either alias", async t => {
  const { directory, absolute, seed, store } = await fixture(t);
  await seed();
  const alias = path.join(directory, "outside-alias.txt");
  await originalFs.link(absolute(REQUEST), alias);
  assert.equal((await originalFs.lstat(absolute(REQUEST))).nlink, 2);
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(await originalFs.readFile(alias, "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
});

test("a preexisting staging junction is refused rather than followed or cleaned", async t => {
  const { directory, absolute, makeDirectoryLink, store } = await fixture(t);
  const outside = path.join(directory, "outside-staging");
  await originalFs.mkdir(outside);
  await originalFs.writeFile(path.join(outside, "foreign.tmp"), ORIGINAL);
  await originalFs.mkdir(absolute(path.posix.dirname(CALL_ARTIFACT_STAGING_ROOT)), { recursive: true });
  await makeDirectoryLink(outside, absolute(CALL_ARTIFACT_STAGING_ROOT));
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.deepEqual(await originalFs.readdir(outside), ["foreign.tmp"]);
  assert.equal(await originalFs.readFile(path.join(outside, "foreign.tmp"), "utf8"), ORIGINAL);
  assert.ok((await originalFs.lstat(absolute(CALL_ARTIFACT_STAGING_ROOT))).isSymbolicLink());
});

test("a call-directory parent junction is refused without modifying its external target", async t => {
  const { directory, absolute, makeDirectoryLink, store } = await fixture(t);
  const outside = path.join(directory, "outside-calls");
  await originalFs.mkdir(path.join(outside, CALL), { recursive: true });
  await originalFs.writeFile(path.join(outside, CALL, "request.md"), ORIGINAL);
  await makeDirectoryLink(outside, absolute("calls"));
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(await originalFs.readFile(path.join(outside, CALL, "request.md"), "utf8"), ORIGINAL);
  assert.deepEqual(await originalFs.readdir(path.join(outside, CALL)), ["request.md"]);
});

test("a destination leaf directory symlink or junction is refused without following or removing it", async t => {
  const { directory, absolute, makeDirectoryLink, store } = await fixture(t);
  const outside = path.join(directory, "outside-leaf");
  await originalFs.mkdir(outside);
  await originalFs.mkdir(path.dirname(absolute(REQUEST)), { recursive: true });
  await originalFs.writeFile(path.join(outside, "marker.txt"), ORIGINAL);
  await makeDirectoryLink(outside, absolute(REQUEST));
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(await originalFs.readFile(path.join(outside, "marker.txt"), "utf8"), ORIGINAL);
  assert.ok((await originalFs.lstat(absolute(REQUEST))).isSymbolicLink());
  assert.deepEqual(await originalFs.readdir(outside), ["marker.txt"]);
});

test("a hard link introduced to the real staging handle after sync blocks publication and preserves evidence", async t => {
  const { directory, root, absolute, seed, store } = await fixture(t);
  await seed();
  const alias = path.join(directory, "synthetic-staging-alias.txt");
  const seam = afterStagingSync(t, temporary => originalFs.link(temporary, alias));
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(seam.invocations, 1);
  assert.ok(seam.staging);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(alias, "utf8"), REPLACEMENT);
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), REPLACEMENT);
  assert.deepEqual(await retainedFiles(root), [path.basename(seam.staging!)]);
});

test("an unlinked-and-replaced staging pathname cannot publish the replacement or erase either file", async t => {
  const { directory, absolute, seed, store } = await fixture(t);
  await seed();
  const kept = path.join(directory, "written-but-not-published.tmp");
  const seam = afterStagingSync(t, async temporary => {
    await originalFs.rename(temporary, kept);
    await originalFs.writeFile(temporary, "SYNTHETIC foreign staging bytes", { flag: "wx" });
  });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(seam.invocations, 1);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(kept, "utf8"), REPLACEMENT);
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), "SYNTHETIC foreign staging bytes");
});

test("a newly hard-linked target after sync is refused, retaining the foreign target and original staging bytes", async t => {
  const { directory, root, absolute, seed, store } = await fixture(t);
  await seed();
  const outside = path.join(directory, "foreign-target.txt"), oldTarget = path.join(directory, "kept-original.txt");
  await originalFs.writeFile(outside, "SYNTHETIC outside unchanged");
  const seam = afterStagingSync(t, async () => {
    await originalFs.rename(absolute(REQUEST), oldTarget);
    await originalFs.link(outside, absolute(REQUEST));
  });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(await originalFs.readFile(outside, "utf8"), "SYNTHETIC outside unchanged");
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), "SYNTHETIC outside unchanged");
  assert.equal(await originalFs.readFile(oldTarget, "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), REPLACEMENT);
  assert.deepEqual(await retainedFiles(root), [path.basename(seam.staging!)]);
});

test("same target identity and bytes with changed baseline timestamps still cannot be silently replaced", async t => {
  const { absolute, seed, store } = await fixture(t);
  await seed();
  const before = await originalFs.lstat(absolute(REQUEST), { bigint: true });
  const seam = afterStagingSync(t, async () => { await originalFs.utimes(absolute(REQUEST), new Date(946684800000), new Date(946684800000)); });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  const after = await originalFs.lstat(absolute(REQUEST), { bigint: true });
  assert.equal(after.dev, before.dev); assert.equal(after.ino, before.ino); assert.notEqual(after.mtimeNs, before.mtimeNs);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), REPLACEMENT);
});

test("a destination absent at admission cannot be silently replaced when another file appears after sync", async t => {
  const { root, absolute, store } = await fixture(t);
  const seam = afterStagingSync(t, async () => {
    await originalFs.mkdir(path.dirname(absolute(REQUEST)), { recursive: true });
    await originalFs.writeFile(absolute(REQUEST), "SYNTHETIC newly appeared target", { flag: "wx" });
  });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(seam.invocations, 1);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), "SYNTHETIC newly appeared target");
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), REPLACEMENT);
  assert.deepEqual(await retainedFiles(root), [path.basename(seam.staging!)]);
});

test("a call parent changed to a junction after sync is rejected before the external destination is changed", async t => {
  const { directory, absolute, seed, makeDirectoryLink, store } = await fixture(t);
  await seed();
  const outside = path.join(directory, "outside-race"), kept = path.join(directory, "kept-calls");
  await originalFs.mkdir(path.join(outside, CALL), { recursive: true });
  await originalFs.writeFile(path.join(outside, CALL, "request.md"), "SYNTHETIC outside marker");
  const seam = afterStagingSync(t, async () => {
    await originalFs.rename(absolute("calls"), kept);
    await makeDirectoryLink(outside, absolute("calls"));
  });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(seam.invocations, 1);
  assert.equal(await originalFs.readFile(path.join(outside, CALL, "request.md"), "utf8"), "SYNTHETIC outside marker");
  assert.equal(await originalFs.readFile(path.join(kept, CALL, "request.md"), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), REPLACEMENT);
});

test("a staging parent replacement after real writer close is detected without cleaning or reusing the replacement", async t => {
  const { directory, absolute, seed, store } = await fixture(t);
  await seed();
  const kept = path.join(directory, "kept-staging");
  const seam = afterStagingClose(t, async temporary => {
    await originalFs.rename(path.dirname(temporary), kept);
    await originalFs.mkdir(path.dirname(temporary));
    await originalFs.writeFile(temporary, "SYNTHETIC replacement namespace", { flag: "wx" });
  });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(seam.invocations, 1);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(path.join(kept, path.basename(seam.staging!)), "utf8"), REPLACEMENT);
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), "SYNTHETIC replacement namespace");
});

test("an exclusive staging-name collision is not overwritten, removed or silently retried under a new name", async t => {
  const { root, absolute, seed, store } = await fixture(t);
  await seed();
  const collisions: string[] = [];
  let renames = 0;
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const file = String(args[0]);
    if (args[1] === "wx" && path.dirname(file) === absolute(CALL_ARTIFACT_STAGING_ROOT)) {
      collisions.push(file);
      await originalFs.writeFile(file, "SYNTHETIC preexisting collision evidence", { flag: "wx" });
    }
    return originalFs.open(...args);
  });
  t.mock.method(fs, "rename", async () => { renames++; throw new Error("rename must not be attempted"); });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), error => error instanceof StorageIoError && error.code === "EEXIST");
  assert.equal(collisions.length, 1); assert.equal(renames, 0);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(collisions[0], "utf8"), "SYNTHETIC preexisting collision evidence");
  assert.deepEqual(await retainedFiles(root), [path.basename(collisions[0])]);
});

test("a failure after the real staging sync keeps the synced bytes and never attempts publication", async t => {
  const { root, absolute, seed, store } = await fixture(t);
  await seed();
  const failure = Object.assign(new Error("SYNTHETIC after-sync failure"), { code: "EIO" });
  const seam = afterStagingSync(t, async () => { throw failure; });
  let renames = 0;
  t.mock.method(fs, "rename", async () => { renames++; throw new Error("rename must not be attempted"); });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), error => error instanceof StorageIoError && error.cause === failure);
  assert.equal(seam.invocations, 1); assert.equal(renames, 0);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(seam.staging!, "utf8"), REPLACEMENT);
  assert.deepEqual(await retainedFiles(root), [path.basename(seam.staging!)]);
});

for (const code of ["EXDEV", "EIO"] as const) test(`injected ${code} rename failure preserves target and synced evidence without copy/unlink fallback`, async t => {
  const { root, absolute, seed, store } = await fixture(t);
  await seed();
  const failure = Object.assign(new Error(`SYNTHETIC injected ${code}`), { code });
  let attempts = 0;
  const unexpected: string[] = [];
  t.mock.method(fs, "rename", async () => { attempts++; throw failure; });
  for (const operation of ["copyFile", "unlink", "rm"] as const)
    t.mock.method(fs, operation, () => { unexpected.push(operation); throw new Error(`Unexpected ${operation}`); });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), error => error instanceof StorageIoError && error.code === code && error.cause === failure);
  assert.equal(attempts, 1);
  assert.deepEqual(unexpected, []);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  const retained = await retainedFiles(root);
  assert.equal(retained.length, 1);
  assert.equal(await originalFs.readFile(absolute(`${CALL_ARTIFACT_STAGING_ROOT}/${retained[0]}`), "utf8"), REPLACEMENT);
});

test("persistent Windows sharing failure remains bounded and a later explicit write never reuses failed evidence", { skip: process.platform !== "win32" }, async t => {
  const { root, absolute, seed } = await fixture(t);
  await seed();
  let hooks = 0, attempts = 0;
  const store = new FileRunStore(root, { beforeWrite: () => { hooks++; } });
  const injected = t.mock.method(fs, "rename", async () => { attempts++; throw Object.assign(new Error("SYNTHETIC persistent sharing failure"), { code: "EPERM" }); });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(attempts, 8); assert.equal(hooks, 1);
  const failed = await retainedFiles(root);
  assert.equal(failed.length, 1);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  injected.mock.restore();
  await store.writeCallArtifact(REQUEST, "SYNTHETIC later explicit request\n");
  assert.equal(hooks, 2);
  assert.deepEqual(await retainedFiles(root), failed);
  assert.equal(await originalFs.readFile(absolute(`${CALL_ARTIFACT_STAGING_ROOT}/${failed[0]}`), "utf8"), REPLACEMENT);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), "SYNTHETIC later explicit request\n");
});

test("a target replaced after actual rename is reported failed without rollback, deletion or a false no-publication claim", async t => {
  const { directory, absolute, seed, store } = await fixture(t);
  await seed();
  const published = path.join(directory, "published-then-moved.txt");
  let actualRenames = 0;
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    await originalFs.rename(...args); actualRenames++;
    await originalFs.rename(absolute(REQUEST), published);
    await originalFs.writeFile(absolute(REQUEST), "SYNTHETIC foreign post-rename bytes", { flag: "wx" });
  });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(actualRenames, 1);
  assert.equal(await originalFs.readFile(published, "utf8"), REPLACEMENT);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), "SYNTHETIC foreign post-rename bytes");
});

test("a post-rename new file identity with stable identical bytes retains the existing byte-equivalence fallback, not an identity-continuity claim", async t => {
  const { directory, absolute, seed, store } = await fixture(t);
  await seed();
  const published = path.join(directory, "published-original-identity.txt");
  const writtenIdentities: { dev: bigint; ino: bigint }[] = [];
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    await originalFs.rename(...args);
    const written = await originalFs.lstat(absolute(REQUEST), { bigint: true });
    writtenIdentities.push({ dev: written.dev, ino: written.ino });
    await originalFs.rename(absolute(REQUEST), published);
    await originalFs.writeFile(absolute(REQUEST), REPLACEMENT, { flag: "wx" });
  });
  await store.writeCallArtifact(REQUEST, REPLACEMENT);
  assert.equal(writtenIdentities.length, 1);
  const writtenIdentity = writtenIdentities[0];
  const final = await originalFs.lstat(absolute(REQUEST), { bigint: true });
  assert.ok(final.dev !== writtenIdentity.dev || final.ino !== writtenIdentity.ino);
  assert.equal(final.nlink, 1n);
  assert.equal(await originalFs.readFile(published, "utf8"), REPLACEMENT);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), REPLACEMENT);
});

test("identical post-rename bytes cannot excuse a newly hard-linked destination", async t => {
  const { directory, absolute, seed, store } = await fixture(t);
  await seed();
  const alias = path.join(directory, "post-rename-hardlink.txt");
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    await originalFs.rename(...args); await originalFs.link(absolute(REQUEST), alias);
  });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal((await originalFs.lstat(absolute(REQUEST))).nlink, 2);
  assert.equal(await originalFs.readFile(alias, "utf8"), REPLACEMENT);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), REPLACEMENT);
});

test("foreign staging entries survive a successful and a failed publication; general writeText remains sibling-temporary", async t => {
  const { root, absolute, store } = await fixture(t);
  await originalFs.mkdir(absolute(CALL_ARTIFACT_STAGING_ROOT), { recursive: true });
  const foreign = absolute(`${CALL_ARTIFACT_STAGING_ROOT}/foreign.tmp`);
  await originalFs.writeFile(foreign, "SYNTHETIC foreign evidence", { flag: "wx" });
  await store.writeCallArtifact(REQUEST, ORIGINAL);
  const failed = t.mock.method(fs, "rename", async () => { throw Object.assign(new Error("SYNTHETIC rename refusal"), { code: "EIO" }); });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  failed.mock.restore();
  assert.equal(await originalFs.readFile(foreign, "utf8"), "SYNTHETIC foreign evidence");
  assert.equal((await retainedFiles(root)).length, 2);
  let hookSawSibling = false;
  const generic = new FileRunStore(root, { beforeWrite: async relative => {
    assert.equal(relative, "ordinary.txt");
    hookSawSibling = (await originalFs.readdir(root)).some(name => /^\.ordinary\.txt\.[0-9a-f-]{36}\.tmp$/.test(name));
  } });
  const renames: { from: string; to: string }[] = [];
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    renames.push({ from: String(args[0]), to: String(args[1]) }); await originalFs.rename(...args);
  });
  await generic.writeText("ordinary.txt", "SYNTHETIC ordinary bytes");
  assert.equal(hookSawSibling, true, "the existing ordinary writeText hook retains its original late timing");
  assert.equal(renames.length, 1);
  assert.equal(path.dirname(renames[0].from), root);
  assert.equal(path.dirname(renames[0].to), root);
  assert.equal(await originalFs.readFile(absolute("ordinary.txt"), "utf8"), "SYNTHETIC ordinary bytes");
  assert.equal(await originalFs.readFile(foreign, "utf8"), "SYNTHETIC foreign evidence");
});


// NEW SYNTHETIC union-guard regressions. Append-only draft: original 25 cases and assertions stay byte-for-byte.
// Real persistent changes below are observable; they do not prove renameat, atomic snapshots or invisible ABA safety.
type UnionGuardParents = Map<string, Pick<import("node:fs").BigIntStats, "dev" | "ino">>;
type UnionGuardSnapshot = {
  paths: { resolved: string; leaf: PromiseSettledResult<import("node:fs").BigIntStats> }[];
  parents: UnionGuardParents;
};
type UnionGuardProbe = {
  inspectCallArtifactPaths(relatives: readonly string[], parents: readonly string[], allowMissing?: boolean): Promise<UnionGuardSnapshot>;
  confirmCallArtifactParents(expected: ReadonlyMap<string, Pick<import("node:fs").BigIntStats, "dev" | "ino">>,
    current: ReadonlyMap<string, Pick<import("node:fs").BigIntStats, "dev" | "ino">>): void;
};
type UnionNativeLstat = (file: import("node:fs").PathLike, options: { bigint: true },
  callback: (error: NodeJS.ErrnoException | null, stat: import("node:fs").BigIntStats) => void) => void;
function recordUnionNativeLstats(t: TestContext, dispatched: string[]): void {
  const native = fsCallbacks.lstat as unknown as UnionNativeLstat;
  const record: UnionNativeLstat = (file, options, callback) => {
    dispatched.push(path.resolve(String(file)));
    native(file, options, callback);
  };
  t.mock.method(fsCallbacks, "lstat", record as typeof fsCallbacks.lstat);
}

test("one union guard dispatches shared parents and duplicate leaves once, while the next guard observes persistent parent and target changes", async t => {
  const { directory, root, absolute, seed, store } = await fixture(t);
  await seed();
  const staging = CALL_ARTIFACT_STAGING_ROOT + "/22222222-2222-4222-8222-222222222222.tmp";
  await originalFs.mkdir(absolute(CALL_ARTIFACT_STAGING_ROOT), { recursive: true });
  await originalFs.writeFile(absolute(staging), REPLACEMENT, { flag: "wx" });
  const probe = store as unknown as UnionGuardProbe;
  assert.equal(typeof probe.inspectCallArtifactPaths, "function");
  const dispatched: string[] = [];
  recordUnionNativeLstats(t, dispatched);
  const relatives = [REQUEST, staging, REQUEST], parents = [staging, REQUEST, staging];
  const first = await probe.inspectCallArtifactPaths(relatives, parents);
  const firstDispatch = dispatched.splice(0);
  assert.equal(first.paths.length, 3);
  assert.equal(first.paths[0].leaf, first.paths[2].leaf, "duplicate leaf outcomes refer to the same single native observation");
  assert.equal(new Set(firstDispatch).size, firstDispatch.length, "shared leaf/parent components dispatch once within this guard");
  assert.equal(firstDispatch.length, first.parents.size + 2);
  for (const file of [absolute(REQUEST), absolute(staging), absolute("calls"), absolute("run"), root])
    assert.equal(firstDispatch.filter(item => item === path.resolve(file)).length, 1, file);
  const firstTarget = first.paths[0].leaf;
  assert.equal(firstTarget.status, "fulfilled");

  const keptCalls = path.join(directory, "union-guard-kept-calls");
  const changedTarget = "SYNTHETIC persistent replacement target with deliberately different length\n";
  await originalFs.rename(absolute("calls"), keptCalls);
  await originalFs.mkdir(path.dirname(absolute(REQUEST)), { recursive: true });
  await originalFs.writeFile(absolute(REQUEST), changedTarget, { flag: "wx" });
  await originalFs.utimes(absolute(REQUEST), new Date(946684800000), new Date(946684800000));
  dispatched.length = 0;
  const second = await probe.inspectCallArtifactPaths(relatives, parents);
  assert.equal(new Set(dispatched).size, dispatched.length);
  assert.equal(dispatched.length, second.parents.size + 2);
  for (const file of [absolute(REQUEST), absolute(staging), absolute("calls"), absolute("run"), root])
    assert.equal(dispatched.filter(item => item === path.resolve(file)).length, 1, "new native dispatch: " + file);
  const secondTarget = second.paths[0].leaf;
  assert.equal(secondTarget.status, "fulfilled");
  assert.notEqual(secondTarget.value.size, firstTarget.value.size);
  assert.notEqual(secondTarget.value.mtimeNs, firstTarget.value.mtimeNs);
  assert.throws(() => probe.confirmCallArtifactParents(first.parents, second.parents), /parent changed/);
  assert.equal(await originalFs.readFile(path.join(keptCalls, CALL, "request.md"), "utf8"), ORIGINAL);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), changedTarget);
  assert.equal(await originalFs.readFile(absolute(staging), "utf8"), REPLACEMENT);
});

test("checkRename B observes a target timestamp change made only after the real staging verification reader closes", async t => {
  const { root, absolute, seed, store } = await fixture(t);
  await seed();
  const initial = await originalFs.lstat(absolute(REQUEST), { bigint: true });
  const state = { staging: "", verificationReads: 0, verificationCloses: 0, mutations: 0, renames: 0 };
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalFs.open(...args), target = String(args[0]);
    if (args[1] === "r" && path.dirname(target) === absolute(CALL_ARTIFACT_STAGING_ROOT)) {
      state.staging = target; state.verificationReads++;
      const close = handle.close.bind(handle);
      t.mock.method(handle, "close", async () => {
        await close(); state.verificationCloses++;
        if (state.mutations === 0) {
          await originalFs.utimes(absolute(REQUEST), new Date(946684800000), new Date(946684800000));
          state.mutations++;
        }
      });
    }
    return handle;
  });
  t.mock.method(fs, "rename", async () => { state.renames++; throw new Error("SYNTHETIC late target change must reject before rename"); });
  await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
  assert.equal(state.verificationReads, 1);
  assert.equal(state.verificationCloses, 1);
  assert.equal(state.mutations, 1);
  assert.equal(state.renames, 0, "checkRename B must not reuse checkRename A's earlier target result");
  const changed = await originalFs.lstat(absolute(REQUEST), { bigint: true });
  assert.equal(changed.dev, initial.dev); assert.equal(changed.ino, initial.ino);
  assert.notEqual(changed.mtimeNs, initial.mtimeNs);
  assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), ORIGINAL);
  assert.notEqual(state.staging, "");
  assert.equal(await originalFs.readFile(state.staging, "utf8"), REPLACEMENT);
  assert.deepEqual(await retainedFiles(root), [path.basename(state.staging)]);
});

test("a sharing retry freshly inspects the changed target before opening the staging file for a second verification",
  { skip: process.platform !== "win32" }, async t => {
    const { root, absolute, seed, store } = await fixture(t);
    await seed();
    const foreign = "SYNTHETIC persistent target bytes after the first rejected rename\n";
    const dispatched: string[] = [];
    const state = { staging: "", verificationReads: 0, renames: 0, retryDispatchStart: 0 };
    recordUnionNativeLstats(t, dispatched);
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const handle = await originalFs.open(...args), target = String(args[0]);
      if (args[1] === "r" && path.dirname(target) === absolute(CALL_ARTIFACT_STAGING_ROOT)) state.verificationReads++;
      return handle;
    });
    t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
      state.renames++; state.staging = String(args[0]);
      assert.equal(String(args[1]), absolute(REQUEST));
      if (state.renames === 1) {
        await originalFs.writeFile(absolute(REQUEST), foreign);
        state.retryDispatchStart = dispatched.length;
        throw Object.assign(new Error("SYNTHETIC first sharing refusal with persistent changed target"), { code: "EPERM" });
      }
      throw new Error("SYNTHETIC changed target must reject before any second rename attempt");
    });
    await assert.rejects(store.writeCallArtifact(REQUEST, REPLACEMENT), StorageIoError);
    assert.equal(state.renames, 1);
    assert.equal(state.verificationReads, 1, "retry checkRename A must reject before a second staging verification read");
    const retryDispatches = dispatched.slice(state.retryDispatchStart);
    assert.ok(retryDispatches.includes(path.resolve(absolute(REQUEST))), "fresh target native lstat after the sharing wait");
    assert.ok(retryDispatches.includes(path.resolve(state.staging)), "fresh source native lstat after the sharing wait");
    assert.equal(await originalFs.readFile(absolute(REQUEST), "utf8"), foreign);
    assert.notEqual(state.staging, "");
    assert.equal(await originalFs.readFile(state.staging, "utf8"), REPLACEMENT);
    assert.deepEqual(await retainedFiles(root), [path.basename(state.staging)]);
  });


// SYNTHETIC root-string mutation fixtures for the proposed per-write lexical plan only.
// These do not assert an atomic filesystem snapshot, unobservable ABA detection or rollback.
function replaceSyntheticStoreRoot(store: FileRunStore, root: string): void {
  Object.defineProperty(store, "root", { value: root, writable: true, configurable: true });
}

async function syntheticForeignRoot(directory: string) {
  const root = path.join(directory, "foreign-root"), marker = path.join(root, "marker.txt");
  await originalFs.mkdir(root);
  await originalFs.writeFile(marker, "SYNTHETIC foreign bytes must remain untouched\n", { flag: "wx" });
  return {
    root,
    async assertUntouched() {
      assert.deepEqual(await originalFs.readdir(root), ["marker.txt"]);
      assert.equal(await originalFs.readFile(marker, "utf8"), "SYNTHETIC foreign bytes must remain untouched\n");
    },
  };
}

function rejectedForSyntheticRootChange(error: unknown): boolean {
  return error instanceof StorageIoError && error.cause instanceof Error
    && /Call artifact root changed during this operation/.test(error.cause.message);
}

for (const phase of ["beforeWrite", "content-getter"] as const) {
  test("lexical plan rejects root mutation by " + phase + " before any filesystem IO", async t => {
    const f = await fixture(t), foreign = await syntheticForeignRoot(f.directory);
    const state = { hooks: 0, getters: 0 };
    const store = new FileRunStore(f.root, { beforeWrite: () => {
      state.hooks++;
      if (phase === "beforeWrite") replaceSyntheticStoreRoot(store, foreign.root);
    } });
    const value = {
      get neutral() {
        state.getters++;
        if (phase === "content-getter") replaceSyntheticStoreRoot(store, foreign.root);
        return "SYNTHETIC JSON only";
      },
    };
    const io = forbidIo(t);
    await assert.rejects(store.writeCallArtifactJson("calls/" + CALL + "/meta.json", value), rejectedForSyntheticRootChange);
    assert.equal(state.hooks, 1);
    assert.equal(state.getters, phase === "beforeWrite" ? 0 : 1);
    assert.deepEqual(io, []);
    // Restore solely for technical verification/cleanup after the zero-IO assertions.
    t.mock.restoreAll();
    assert.deepEqual(await originalFs.readdir(f.root), []);
    await foreign.assertUntouched();
  });
}

test("lexical plan closes the real wx FD when its returned open changes root, without writing or renaming", async t => {
  const f = await fixture(t), foreign = await syntheticForeignRoot(f.directory);
  const state = { opened: 0, closed: 0, writes: 0, renames: 0, staging: "" };
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalFs.open(...args), target = String(args[0]);
    if (args[1] === "wx" && path.dirname(target) === f.absolute(CALL_ARTIFACT_STAGING_ROOT)) {
      state.opened++; state.staging = target;
      const close = handle.close.bind(handle), writeFile = handle.writeFile.bind(handle);
      t.mock.method(handle, "close", async () => { await close(); state.closed++; });
      t.mock.method(handle, "writeFile", async (...writeArgs: Parameters<typeof handle.writeFile>) => {
        state.writes++; return writeFile(...writeArgs);
      });
      replaceSyntheticStoreRoot(f.store, foreign.root);
    }
    return handle;
  });
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    state.renames++; return originalFs.rename(...args);
  });
  await assert.rejects(f.store.writeCallArtifact(REQUEST, REPLACEMENT), rejectedForSyntheticRootChange);
  assert.equal(state.opened, 1);
  assert.equal(state.closed, 1, "real close must still run after the post-open root check fails");
  assert.equal(state.writes, 0);
  assert.equal(state.renames, 0);
  assert.notEqual(state.staging, "");
  assert.equal((await originalFs.readFile(state.staging)).length, 0);
  assert.deepEqual(await retainedFiles(f.root), [path.basename(state.staging)]);
  await assert.rejects(originalFs.readFile(f.absolute(REQUEST)), { code: "ENOENT" });
  await foreign.assertUntouched();
});

test("lexical plan refuses publication after source verifier real close changes root; original source evidence remains", async t => {
  const f = await fixture(t), foreign = await syntheticForeignRoot(f.directory);
  await f.seed();
  const state = { sourceReads: 0, sourceClosed: 0, renames: 0, staging: "" };
  t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
    const handle = await originalFs.open(...args), target = String(args[0]);
    if (args[1] === "wx" && path.dirname(target) === f.absolute(CALL_ARTIFACT_STAGING_ROOT)) state.staging = target;
    if (args[1] === "r" && path.dirname(target) === f.absolute(CALL_ARTIFACT_STAGING_ROOT)) {
      state.sourceReads++;
      const close = handle.close.bind(handle);
      t.mock.method(handle, "close", async () => {
        await close(); state.sourceClosed++;
        replaceSyntheticStoreRoot(f.store, foreign.root);
      });
    }
    return handle;
  });
  t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
    state.renames++; return originalFs.rename(...args);
  });
  await assert.rejects(f.store.writeCallArtifact(REQUEST, REPLACEMENT), rejectedForSyntheticRootChange);
  assert.equal(state.sourceReads, 1);
  assert.equal(state.sourceClosed, 1);
  // The explicit verifier post-close root fence can reject before checkRename B is invoked.
  // In either case it is forbidden to reuse A or rename without a new, valid B observation.
  assert.equal(state.renames, 0);
  assert.equal(await originalFs.readFile(f.absolute(REQUEST), "utf8"), ORIGINAL);
  assert.notEqual(state.staging, "");
  assert.equal(await originalFs.readFile(state.staging, "utf8"), REPLACEMENT);
  assert.deepEqual(await retainedFiles(f.root), [path.basename(state.staging)]);
  await foreign.assertUntouched();
});

for (const phase of ["real-rename", "final-reader-close"] as const) {
  test("lexical plan reports failure after " + phase + " changes root without rollback or foreign cleanup", async t => {
    const f = await fixture(t), foreign = await syntheticForeignRoot(f.directory);
    await f.seed();
    const state = { renames: 0, targetReads: 0, targetClosed: 0, cleanup: [] as string[], staging: "" };
    t.mock.method(fs, "open", async (...args: Parameters<typeof fs.open>) => {
      const handle = await originalFs.open(...args), target = String(args[0]);
      if (args[1] === "wx" && path.dirname(target) === f.absolute(CALL_ARTIFACT_STAGING_ROOT)) state.staging = target;
      if (args[1] === "r" && target === f.absolute(REQUEST)) {
        state.targetReads++;
        const close = handle.close.bind(handle);
        t.mock.method(handle, "close", async () => {
          await close(); state.targetClosed++;
          if (phase === "final-reader-close") replaceSyntheticStoreRoot(f.store, foreign.root);
        });
      }
      return handle;
    });
    t.mock.method(fs, "rename", async (...args: Parameters<typeof fs.rename>) => {
      await originalFs.rename(...args); state.renames++;
      if (phase === "real-rename") replaceSyntheticStoreRoot(f.store, foreign.root);
    });
    for (const method of ["copyFile", "unlink", "rm"] as const) {
      t.mock.method(fs, method, () => {
        state.cleanup.push(method);
        throw new Error("SYNTHETIC cleanup/copy must never run after root uncertainty");
      });
    }
    await assert.rejects(f.store.writeCallArtifact(REQUEST, REPLACEMENT), rejectedForSyntheticRootChange);
    assert.equal(state.renames, 1, "the real original-path rename already occurred and cannot be claimed rolled back");
    assert.equal(state.targetReads, phase === "real-rename" ? 0 : 1);
    assert.equal(state.targetClosed, phase === "real-rename" ? 0 : 1);
    assert.deepEqual(state.cleanup, []);
    assert.equal(await originalFs.readFile(f.absolute(REQUEST), "utf8"), REPLACEMENT);
    assert.notEqual(state.staging, "");
    await assert.rejects(originalFs.readFile(state.staging), { code: "ENOENT" });
    assert.deepEqual(await retainedFiles(f.root), []);
    await foreign.assertUntouched();
  });
}

// Generic inspect fastpath regressions only. Proposed append to this NEW test file;
// all existing publisher and generic-store tests remain intact and are still required.
type SingleInspectNative = (...args: unknown[]) => void;
type SingleInspectCallback = (error: NodeJS.ErrnoException | null, info?: unknown) => void;
function singleInspectOriginalComponents(root: string, relative: string): string[] {
  const filesystemRoot = path.parse(root).root;
  const parts = [...path.relative(filesystemRoot, root).split(path.sep).filter(Boolean), ...relative.split("/").filter(Boolean)];
  const components = [filesystemRoot];
  for (const part of parts) components.push(path.join(components[components.length - 1], part));
  return components;
}
function singleInspectTrace(t: TestContext) {
  const native = fsCallbacks.lstat.bind(fsCallbacks) as unknown as SingleInspectNative;
  const dispatched: string[] = [];
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    if ((args[1] as { bigint?: unknown } | undefined)?.bigint !== true) { native(...args); return; }
    dispatched.push(String(args[0]));
    const callback = args.at(-1) as SingleInspectCallback;
    native(...args.slice(0, -1), (error: NodeJS.ErrnoException | null, info?: unknown) => {
      if (!error && info) {
        assert.equal(typeof (info as { dev: unknown }).dev, "bigint");
        assert.equal(typeof (info as { ino: unknown }).ino, "bigint");
      }
      callback(error, info);
    });
  });
  return dispatched;
}

test("single inspect fastpath keeps every fresh native component in original order on warm file-stat hits", async t => {
  const f = await fixture(t), relative = "data/single-inspect.txt", target = f.absolute(relative);
  await originalFs.mkdir(path.dirname(target));
  await originalFs.writeFile(target, "ONE");
  const dispatched = singleInspectTrace(t), expected = singleInspectOriginalComponents(f.root, relative);
  assert.equal((await f.store.fileStat(relative))?.size, 3);
  assert.deepEqual(dispatched, expected);
  await originalFs.writeFile(target, "CHANGED");
  dispatched.length = 0;
  assert.equal((await f.store.fileStat(relative))?.size, 7);
  assert.deepEqual(dispatched, expected, "a warm lexical plan still dispatches every current native lstat");
  await originalFs.unlink(target);
  dispatched.length = 0;
  assert.equal(await f.store.fileStat(relative), null);
  assert.deepEqual(dispatched, expected, "a later missing leaf is observed by the same fresh native chain");
});

test("single inspect fastpath handles root-only listing while zero and multiple path fallbacks retain original dispatch", async t => {
  const f = await fixture(t);
  await originalFs.mkdir(f.absolute("data"));
  await originalFs.writeFile(f.absolute("data/a.txt"), "A");
  await originalFs.writeFile(f.absolute("data/b.txt"), "BB");
  const dispatched = singleInspectTrace(t);
  assert.deepEqual(await f.store.list(""), ["data"]);
  assert.deepEqual(dispatched, singleInspectOriginalComponents(f.root, ""));
  dispatched.length = 0;
  assert.deepEqual([...await f.store.statMany([])], []);
  assert.deepEqual(dispatched, [], "zero plans still start zero physical queries");
  const relatives = ["data/a.txt", "data/b.txt", "data/a.txt"];
  const result = await f.store.statMany(relatives);
  assert.equal(result.get("data/a.txt")?.size, 1);
  assert.equal(result.get("data/b.txt")?.size, 2);
  assert.deepEqual(dispatched, [...new Set(relatives.flatMap(relative => singleInspectOriginalComponents(f.root, relative)))], "the original multi-path union/order is unchanged");
});

test("single inspect fastpath preserves all-settle and first-component error identity for asynchronous and synchronous errors", async t => {
  const f = await fixture(t), relative = "data/a.txt", target = f.absolute(relative);
  await originalFs.mkdir(path.dirname(target));
  await originalFs.writeFile(target, "A");
  const native = fsCallbacks.lstat.bind(fsCallbacks) as unknown as SingleInspectNative;
  const expected = singleInspectOriginalComponents(f.root, relative), dispatched: string[] = [], completed: string[] = [];
  const first = Object.assign(new Error("SYNTHETIC first root callback failure"), { code: "EIO" });
  const second = Object.assign(new Error("SYNTHETIC later leaf callback failure"), { code: "EACCES" });
  let synchronous = false;
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    if ((args[1] as { bigint?: unknown } | undefined)?.bigint !== true) { native(...args); return; }
    const file = String(args[0]), callback = args.at(-1) as SingleInspectCallback;
    dispatched.push(file);
    if (file === f.root) {
      if (synchronous) throw first;
      setImmediate(() => { completed.push("root"); callback(first); callback(null, undefined); }); return;
    }
    if (file === target) { completed.push("leaf"); callback(second); return; }
    native(...args);
  });
  const originalFirstError = (error: unknown) => error instanceof StorageIoError && error.cause === first && error.code === "EIO";
  await assert.rejects(f.store.fileStat(relative), originalFirstError);
  assert.deepEqual(dispatched, expected, "later native calls cannot be skipped after the earlier component fails");
  assert.deepEqual(completed, ["leaf", "root"], "actual callback completion order differs from error precedence");
  synchronous = true; dispatched.length = 0; completed.length = 0;
  await assert.rejects(f.store.fileStat(relative), originalFirstError);
  assert.deepEqual(dispatched, expected, "a synchronous native throw still leaves the complete batch dispatched");
  assert.deepEqual(completed, ["leaf"]);
});

test("single inspect fastpath keeps a fresh parent-link rejection before a later leaf error after a warm hit", async t => {
  const f = await fixture(t), relative = "data/a.txt", target = f.absolute(relative), parent = path.dirname(target);
  await originalFs.mkdir(parent);
  await originalFs.writeFile(target, "A");
  assert.equal(await f.store.readText(relative), "A");
  const native = fsCallbacks.lstat.bind(fsCallbacks) as unknown as SingleInspectNative;
  const dispatched: string[] = [], completed: string[] = [];
  const leafError = Object.assign(new Error("SYNTHETIC leaf failure must not displace parent-link refusal"), { code: "EACCES" });
  t.mock.method(fsCallbacks, "lstat", (...args: unknown[]) => {
    if ((args[1] as { bigint?: unknown } | undefined)?.bigint !== true) { native(...args); return; }
    const file = String(args[0]), callback = args.at(-1) as SingleInspectCallback;
    dispatched.push(file);
    if (file === target) { completed.push("leaf-error"); callback(leafError); return; }
    if (file === parent) {
      native(...args.slice(0, -1), (error: NodeJS.ErrnoException | null, info?: unknown) => {
        if (error || !info) { callback(error, info); return; }
        // Explicit neutral link-bit fault seam over the actual fresh bigint stat;
        // this is not a claim that the fixture made an OS symlink or junction.
        const linked = new Proxy(info as object, { get(value, property) {
          if (property === "isSymbolicLink") return () => true;
          const item = Reflect.get(value, property, value);
          return typeof item === "function" ? item.bind(value) : item;
        } });
        completed.push("parent-link"); callback(null, linked);
      });
      return;
    }
    native(...args);
  });
  await assert.rejects(f.store.readText(relative), error => error instanceof StorageIoError
    && error.cause !== leafError && /Symbolic links and junctions/.test(error.message));
  assert.deepEqual(dispatched, singleInspectOriginalComponents(f.root, relative));
  assert.deepEqual(completed, ["leaf-error", "parent-link"], "all callbacks settle, but parent path semantics still win");
  assert.equal(await originalFs.readFile(target, "utf8"), "A");
});

test("single inspect fastpath preserves validation before cached hits and original generic root rebasing", async t => {
  const f = await fixture(t), relative = "data/a.txt", foreign = path.join(f.directory, "other-synthetic-root");
  await originalFs.mkdir(path.dirname(f.absolute(relative)));
  await originalFs.writeFile(f.absolute(relative), "ORIGINAL");
  await originalFs.mkdir(path.join(foreign, "data"), { recursive: true });
  await originalFs.writeFile(path.join(foreign, "data/a.txt"), "OTHER");
  const dispatched = singleInspectTrace(t);
  assert.equal(await f.store.readText(relative), "ORIGINAL");
  assert.deepEqual(dispatched, singleInspectOriginalComponents(f.root, relative));
  dispatched.length = 0;
  for (const invalid of ["../data/a.txt", "data/../a.txt", "/data/a.txt", "data//a.txt", "data/a.txt:stream", "data/NUL"])
    await assert.rejects(f.store.readText(invalid));
  assert.deepEqual(dispatched, [], "even a warmed key cannot bypass path validation");
  // This generic inspect contract remains the old one; the separately hardened
  // per-write call publisher is NOT allowed to change unrelated store semantics.
  Object.defineProperty(f.store, "root", { value: foreign, writable: true, configurable: true });
  assert.equal(await f.store.readText(relative), "OTHER");
  assert.deepEqual(dispatched, singleInspectOriginalComponents(foreign, relative));
  Object.defineProperty(f.store, "root", { value: f.root, writable: true, configurable: true });
  assert.equal(await originalFs.readFile(f.absolute(relative), "utf8"), "ORIGINAL");
});
