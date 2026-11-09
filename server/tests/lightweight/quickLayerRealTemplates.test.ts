// Real-builder provenance and private-copy isolation of the opt-in K1 fixture pool.
// Offline scripted answers / synthetic compiler only; no model, API or listening service.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
const runtime = await import(new URL("../../../tools/lightweight/quick-layer-real-templates.mjs", import.meta.url).href);
const temporary = await import(new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href);
const execute = promisify(execFile);
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
let parent = "";
let owned: Awaited<ReturnType<typeof temporary.createLayerTemporaryDirectory>>;
let pool: Awaited<ReturnType<typeof runtime.createRealTemplatePool>>;
let manifestBytes: Buffer;
let manifestSha256 = "";
let manifest: Awaited<ReturnType<typeof runtime.readRealTemplateManifest>>;

before(async () => {
  parent = await fs.mkdtemp(path.join(os.tmpdir(), "ap-lightweight-real-template-unit-"));
  owned = await temporary.createLayerTemporaryDirectory(parent);
  pool = await runtime.createRealTemplatePool(owned, randomUUID());
  const sourceSha256 = await runtime.realTemplateSourceSha256(repository);
  if (process.env.AP_LW_REAL_TEMPLATE_POOL) {
    // The whole layer already ran the same actual builders. Make a private ordinary copy
    // for adversarial unit mutations; never mutate the other files' shared pool.
    const incoming = await runtime.readRealTemplateManifest(process.env.AP_LW_REAL_TEMPLATE_POOL, process.env.AP_LW_REAL_TEMPLATE_TOKEN,
      process.env.AP_LW_REAL_TEMPLATE_MANIFEST_SHA256, repository);
    assert.equal(incoming.sourceSha256, sourceSha256);
    const profiles = [];
    for (const profile of incoming.profiles) {
      const source = path.join(process.env.AP_LW_REAL_TEMPLATE_POOL, profile.name, profile.rootName);
      assert.equal(runtime.realTemplateTreeSha256(await runtime.realTemplateInventory(source)), profile.treeSha256);
      profiles.push(await runtime.publishRealTemplateProfile(pool.directory, profile.name, source, profile.proof));
    }
    await runtime.sealRealTemplatePool(pool.directory, pool.token, sourceSha256, profiles);
  } else {
    const env = temporary.childTemporaryEnvironment(owned);
    for (const key of ["NODE_TEST_CONTEXT", "AP_LW_REAL_TEMPLATE_POOL", "AP_LW_REAL_TEMPLATE_TOKEN", "AP_LW_REAL_TEMPLATE_MANIFEST_SHA256"]) delete env[key];
    const result = await execute(process.execPath, ["--import", "tsx", path.join(repository, "tools/lightweight/build-real-template-pool.ts"), pool.directory, pool.token, sourceSha256],
      { cwd: path.join(repository, "server"), env, windowsHide: true, timeout: 60_000, maxBuffer: 1_048_576 });
    assert.match(result.stdout, /real template preparation:/);
    assert.match(result.stdout, /(?:ℹ|#) pass 1/);
  }
  manifestBytes = await fs.readFile(path.join(pool.directory, "manifest.json"));
  manifestSha256 = sha256(manifestBytes);
  manifest = await runtime.readRealTemplateManifest(pool.directory, pool.token, manifestSha256, repository);
});

after(async () => {
  if (!parent) return;
  assert.equal(path.dirname(parent), path.resolve(os.tmpdir()));
  assert.ok(path.basename(parent).startsWith("ap-lightweight-real-template-unit-"));
  // Only this unit fixture's private root; no unknown process or existing host cache is touched.
  await fs.rm(parent, { recursive: true, force: true });
});

async function privateParent(label: string) {
  const directory = path.join(parent, label);
  await fs.mkdir(directory);
  return directory;
}

test("sharing is explicit quick-only opt-in; no opt-in and --list preserve the original builder path", async () => {
  assert.equal(runtime.realTemplatesOption([], "quick", null), false);
  assert.equal(runtime.realTemplatesOption(["--shared-real-templates"], "quick", parent), true);
  for (const [args, layer, temp] of [[["--shared-real-templates"], "blind", parent], [["--shared-real-templates"], "quick", null],
    [["--shared-real-templates=true"], "quick", parent], [["--shared-real-templates", "--shared-real-templates"], "quick", parent]] as const)
    assert.throws(() => runtime.realTemplatesOption(args, layer, temp));
  const entries = await fs.readdir(parent);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const listed = await execute(process.execPath, [path.join(repository, "tools/lightweight/run-quick-layer.mjs"), "--list", "--temp-parent", parent, "--shared-real-templates"], { env, windowsHide: true });
  assert.match(listed.stdout, /tests\/lightweight\/injectionMatrixLocalConclusion\.test\.ts/);
  assert.deepEqual(await fs.readdir(parent), entries, "listing created no pool, compiler cache or TEMP");
});

test("all four profiles retain original real-engine deliveries and calls, including all 25 stages, with byte-bound proofs", () => {
  assert.deepEqual(manifest.profiles.map((profile: { name: string; proof: { stageCount: number; calls: unknown[] } }) => [profile.name, profile.proof.stageCount, profile.proof.calls.length]),
    [["at-manuscript-review", 22, 22], ["after-manuscript-review", 23, 23], ["after-final-report", 25, 25], ["service-base", 25, 25]]);
  assert.equal(manifest.profiles[3].proof.localVersions, 1);
  assert.match(manifest.profiles[3].proof.compiler, /synthetic PDF fixture, not TeX/);
  assert.equal(manifest.sourceSha256.length, 64);
});

test("each file gets independent ordinary copies, identical records and task ids; mutating one never changes the pool or another copy", async () => {
  const first = await runtime.copyRealTemplate(pool.directory, "after-final-report", await privateParent("first"), pool.token, manifestSha256, repository);
  const second = await runtime.copyRealTemplate(pool.directory, "after-final-report", await privateParent("second"), pool.token, manifestSha256, repository);
  assert.equal(first.taskId, second.taskId);
  assert.notEqual(first.root, second.root);
  assert.ok(!first.root.startsWith(pool.directory));
  const relative = "stages/25-final_report/body.md";
  const bytes = await fs.readFile(path.join(second.root, relative));
  const profile = manifest.profiles.find((entry: { name: string }) => entry.name === "after-final-report");
  const shared = path.join(pool.directory, profile.name, profile.rootName, relative);
  assert.deepEqual(await fs.readFile(shared), bytes);
  assert.equal((await fs.stat(path.join(first.root, relative))).nlink, 1);
  await fs.writeFile(path.join(first.root, relative), "private fixture edit\n");
  assert.deepEqual(await fs.readFile(shared), bytes);
  assert.deepEqual(await fs.readFile(path.join(second.root, relative)), bytes);
});

test("token/manifest/source mismatch and extra proof fields fail closed, without silently rebuilding", async () => {
  const destination = await privateParent("bad-bindings");
  await assert.rejects(runtime.copyRealTemplate(pool.directory, "service-base", destination, randomUUID(), manifestSha256, repository));
  await assert.rejects(runtime.copyRealTemplate(pool.directory, "service-base", destination, pool.token, "0".repeat(64), repository));
  for (const change of [(record: Record<string, unknown>) => { record.sourceSha256 = "0".repeat(64); },
    (record: Record<string, unknown>) => { record.unapproved = true; },
    (record: Record<string, unknown>) => { (record.profiles as { proof: Record<string, unknown> }[])[0].proof.unapproved = true; },
    (record: Record<string, unknown>) => { (record.profiles as { proof: Record<string, unknown> }[])[0].proof.stageCount = 25; },
    (record: Record<string, unknown>) => { (record.profiles as { proof: Record<string, unknown> }[])[0].proof.stateSha256 = "0".repeat(64); }]) {
    const changed = JSON.parse(manifestBytes.toString("utf8")) as Record<string, unknown>;
    change(changed);
    const bytes = JSON.stringify(changed);
    await fs.writeFile(path.join(pool.directory, "manifest.json"), bytes);
    try { await assert.rejects(runtime.copyRealTemplate(pool.directory, "service-base", destination, pool.token, sha256(bytes), repository)); }
    finally { await fs.writeFile(path.join(pool.directory, "manifest.json"), manifestBytes); }
  }
  assert.deepEqual(await fs.readdir(destination), []);
});

test("already-validated manifest and profile corruption are checked again before every private copy", async () => {
  const destination = await privateParent("corrupt");
  await fs.writeFile(path.join(pool.directory, "manifest.json"), "{}\n");
  try { await assert.rejects(runtime.copyRealTemplate(pool.directory, "after-final-report", destination, pool.token, manifestSha256, repository)); }
  finally { await fs.writeFile(path.join(pool.directory, "manifest.json"), manifestBytes); }
  const profile = manifest.profiles.find((entry: { name: string }) => entry.name === "after-final-report");
  const target = path.join(pool.directory, profile.name, profile.rootName, "run/state.json");
  const bytes = await fs.readFile(target);
  await fs.writeFile(target, "corrupt\n");
  try { await assert.rejects(runtime.copyRealTemplate(pool.directory, profile.name, destination, pool.token, manifestSha256, repository)); }
  finally { await fs.writeFile(target, bytes); }
  assert.deepEqual(await fs.readdir(destination), []);
});

test("a profile directory junction is refused without reading the external target", async () => {
  const outside = await privateParent("outside");
  await fs.writeFile(path.join(outside, "sentinel.txt"), "untouched\n");
  const profile = manifest.profiles[0];
  const location = path.join(pool.directory, profile.name, profile.rootName);
  const moved = `${location}-saved`;
  await fs.rename(location, moved);
  await fs.symlink(outside, location, process.platform === "win32" ? "junction" : "dir");
  try { await assert.rejects(runtime.copyRealTemplate(pool.directory, profile.name, await privateParent("junction-copy"), pool.token, manifestSha256, repository)); }
  finally { await fs.unlink(location); await fs.rename(moved, location); }
  assert.equal(await fs.readFile(path.join(outside, "sentinel.txt"), "utf8"), "untouched\n");
});

test("all three original helper entrypoints consume private copies while keeping every shared profile byte unchanged", async () => {
  const script = path.join(parent, "helper-entrypoints.mjs");
  const moduleUrl = (file: string) => new URL(`./helpers/${file}.ts`, import.meta.url).href;
  await fs.writeFile(script, `import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { atManuscriptReview, afterManuscriptReview } from ${JSON.stringify(moduleUrl("manuscriptMatrix"))};
import { afterFinalReport } from ${JSON.stringify(moduleUrl("manuscriptPdf"))};
import { serviceBase } from ${JSON.stringify(moduleUrl("localConclusion"))};
import { realTemplateInventory, realTemplateTreeSha256, readRealTemplateManifest } from ${JSON.stringify(new URL("../../../tools/lightweight/quick-layer-real-templates.mjs", import.meta.url).href)};
test("actual shared helper entrypoints preserve all private copies", async () => {
  const manifest = await readRealTemplateManifest(process.env.AP_LW_REAL_TEMPLATE_POOL, process.env.AP_LW_REAL_TEMPLATE_TOKEN, process.env.AP_LW_REAL_TEMPLATE_MANIFEST_SHA256, ${JSON.stringify(repository)});
  const service = await serviceBase();
  const roots = [await atManuscriptReview(), await afterManuscriptReview(), await afterFinalReport(), service.appData];
  for (const [index, root] of roots.entries()) {
    assert.ok(!root.startsWith(process.env.AP_LW_REAL_TEMPLATE_POOL));
    const profile = manifest.profiles[index];
    assert.equal(realTemplateTreeSha256(await realTemplateInventory(root)), profile.treeSha256);
    if (index === 3) assert.equal(service.taskId, profile.taskId);
    else assert.equal(path.basename(root), profile.taskId);
  }
});\n`);
  const env = temporary.childTemporaryEnvironment(owned);
  delete env.NODE_TEST_CONTEXT;
  env.AP_LW_REAL_TEMPLATE_POOL = pool.directory;
  env.AP_LW_REAL_TEMPLATE_TOKEN = pool.token;
  env.AP_LW_REAL_TEMPLATE_MANIFEST_SHA256 = manifestSha256;
  const result = await execute(process.execPath, ["--import", "tsx", script], { cwd: path.join(repository, "server"), env, windowsHide: true, timeout: 60_000, maxBuffer: 1_048_576 });
  assert.match(result.stdout, /(?:ℹ|#) pass 1/);
  for (const profile of manifest.profiles)
    assert.equal(runtime.realTemplateTreeSha256(await runtime.realTemplateInventory(path.join(pool.directory, profile.name, profile.rootName))), profile.treeSha256);
});

test("pool cleanup refuses a same-byte file replacement made during its inventory read", { concurrency: false }, async () => {
  const localOwned = await temporary.createLayerTemporaryDirectory(parent);
  const localPool = await runtime.createRealTemplatePool(localOwned, randomUUID());
  const target = path.join(localPool.directory, "known.txt");
  const saved = path.join(localOwned.directory, "known-saved.txt");
  const bytes = Buffer.from("known private bytes\n");
  await fs.writeFile(target, bytes, { flag: "wx" });
  const expected = await runtime.realTemplateInventory(localPool.directory);
  const originalIdentity = await fs.lstat(target, { bigint: true });
  const originalRead = fs.readFile;
  let swapped = false;
  let retained;
  // Keep the original inode alive outside this pool, then return its already-read
  // bytes. A second identity snapshot would incorrectly bless the new file.
  fs.readFile = (async (...args: Parameters<typeof fs.readFile>) => {
    const result = await Reflect.apply(originalRead, fs, args);
    if (args[0] === target && !swapped) {
      swapped = true;
      await fs.rename(target, saved);
      await fs.writeFile(target, bytes, { flag: "wx" });
    }
    return result;
  }) as typeof fs.readFile;
  try { retained = await runtime.cleanupRealTemplatePool(localPool, expected); }
  finally { fs.readFile = originalRead; }
  assert.equal(swapped, true);
  assert.equal(retained.confirmed, false);
  assert.equal(retained.reason, "pool_inventory_or_identity_unconfirmed");
  assert.notEqual((await fs.lstat(target, { bigint: true })).ino, originalIdentity.ino);
  assert.equal((await fs.lstat(saved, { bigint: true })).ino, originalIdentity.ino);
  assert.deepEqual(await fs.readFile(target), bytes);
  assert.deepEqual(await fs.readFile(saved), bytes);
  const refreshed = await runtime.realTemplateInventory(localPool.directory);
  assert.equal((await runtime.cleanupRealTemplatePool(localPool, refreshed)).confirmed, true);
  await fs.unlink(saved);
  assert.equal((await temporary.cleanupLayerTemporaryDirectory(localOwned)).confirmed, true);
});

test("pool cleanup preserves changed content even when its byte length is unchanged", async () => {
  const localOwned = await temporary.createLayerTemporaryDirectory(parent);
  const localPool = await runtime.createRealTemplatePool(localOwned, randomUUID());
  const target = path.join(localPool.directory, "known.txt");
  const bytes = Buffer.from("before\n"), changed = Buffer.from("change\n");
  assert.equal(changed.length, bytes.length);
  await fs.writeFile(target, bytes, { flag: "wx" });
  const expected = await runtime.realTemplateInventory(localPool.directory);
  await fs.writeFile(target, changed);
  const retained = await runtime.cleanupRealTemplatePool(localPool, expected);
  assert.equal(retained.confirmed, false);
  assert.equal(retained.reason, "pool_inventory_or_identity_unconfirmed");
  assert.deepEqual(await fs.readFile(target), changed);
  await fs.writeFile(target, bytes);
  assert.equal((await runtime.cleanupRealTemplatePool(localPool, expected)).confirmed, true);
  assert.equal((await temporary.cleanupLayerTemporaryDirectory(localOwned)).confirmed, true);
});

test("pool cleanup refuses a hard-linked file and preserves both private paths", async () => {
  const localOwned = await temporary.createLayerTemporaryDirectory(parent);
  const localPool = await runtime.createRealTemplatePool(localOwned, randomUUID());
  const target = path.join(localPool.directory, "known.txt");
  const linked = path.join(localOwned.directory, "known-linked.txt");
  const bytes = Buffer.from("private hard-link sentinel\n");
  await fs.writeFile(target, bytes, { flag: "wx" });
  const expected = await runtime.realTemplateInventory(localPool.directory);
  await fs.link(target, linked);
  try {
    assert.equal((await fs.lstat(target, { bigint: true })).nlink, 2n);
    const retained = await runtime.cleanupRealTemplatePool(localPool, expected);
    assert.equal(retained.confirmed, false);
    assert.equal(retained.reason, "pool_inventory_or_identity_unconfirmed");
    assert.deepEqual(await fs.readFile(target), bytes);
    assert.deepEqual(await fs.readFile(linked), bytes);
  } finally { await fs.unlink(linked); }
  assert.equal((await runtime.cleanupRealTemplatePool(localPool, expected)).confirmed, true);
  assert.equal((await temporary.cleanupLayerTemporaryDirectory(localOwned)).confirmed, true);
});

test("owned pool cleanup preserves an unknown entry and leaves every known byte intact, then removes only the restored known inventory", async () => {
  const expected = await runtime.realTemplateInventory(pool.directory);
  const sentinel = path.join(pool.directory, "unknown.txt");
  await fs.writeFile(sentinel, "keep\n");
  const retained = await runtime.cleanupRealTemplatePool(pool, expected);
  assert.equal(retained.confirmed, false);
  assert.deepEqual(await fs.readFile(path.join(pool.directory, "manifest.json")), manifestBytes);
  assert.equal(await fs.readFile(sentinel, "utf8"), "keep\n");
  await fs.unlink(sentinel);
  const removed = await runtime.cleanupRealTemplatePool(pool, expected);
  assert.equal(removed.confirmed, true, JSON.stringify(removed));
  await assert.rejects(fs.lstat(pool.directory), { code: "ENOENT" });
  assert.equal((await temporary.cleanupLayerTemporaryDirectory(owned)).confirmed, true);
});
