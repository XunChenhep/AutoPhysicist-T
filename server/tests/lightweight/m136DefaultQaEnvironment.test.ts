// Actual Node/tsx code-transform boundaries over small neutral owned files only.
// No model, API, service, science, proof reuse, test-runner recursion or old writes.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const repositoryRoot = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const server = path.join(repositoryRoot, "server"), execute = promisify(execFile);
const runtime = await import(new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href);
const policy = "cold-private-v1";

async function fixture(t: TestContext) {
  const parent = await runtime.defaultLayerTemporaryParent({ repositoryRoot, environment: process.env,
    platform: process.platform, homeDirectory: os.homedir(), temporaryDirectory: os.tmpdir() });
  const root = await fs.mkdtemp(path.join(parent, "ap-m136-code-cache-test-"));
  const identity = await runtime.assertPlainDirectory(root), sources = new Set<string>();
  const layers: { directory: string; parent: string; dev: bigint; ino: bigint; compilerCacheName: string }[] = [];
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(parent)); assert.match(path.basename(root), /^ap-m136-code-cache-test-/);
    const current = await runtime.assertPlainDirectory(root);
    assert.equal(current.dev, identity.dev); assert.equal(current.ino, identity.ino);
    for (const owned of layers) {
      const result = await runtime.cleanupLayerTemporaryDirectory(owned);
      assert.equal(result.confirmed, true, `owned cache cleanup must confirm: ${result.reason}`);
    }
    assert.deepEqual((await fs.readdir(root)).sort(), [...sources].map(file => path.basename(file)).sort(), "unexpected leftovers are preserved, never recursively deleted");
    for (const file of sources) {
      assert.equal(path.dirname(file), root);
      const leaf = await fs.lstat(file, { bigint: true });
      assert.ok(leaf.isFile() && !leaf.isSymbolicLink() && leaf.nlink === 1n);
      await fs.unlink(file);
    }
    const final = await runtime.assertPlainDirectory(root);
    assert.equal(final.dev, identity.dev); assert.equal(final.ino, identity.ino);
    await fs.rmdir(root); // Exact, validated, empty test-owned directory only.
  });
  async function write(name: string, text: string) {
    assert.match(name, /^[A-Za-z0-9_.-]+$/);
    const file = path.join(root, name); await fs.writeFile(file, text); sources.add(file); return file;
  }
  async function layer(layerName: "quick" | "blind") {
    const environment: NodeJS.ProcessEnv = { ...process.env, AP_LW_TEST_CODE_TRANSFORM_CACHE: policy };
    for (const key of Object.keys(environment))
      if (["NODE_TEST_CONTEXT", "AP_LW_TEST_FILE_TIMING_TOKEN", "AP_LW_TEST_FILE_TIMING_ROOT", "AP_LW_PHASE_TIMING_TOKEN", "AP_LW_PHASE_TIMING_ROOT"].includes(key.toUpperCase())) delete environment[key];
    const selected = runtime.codeTransformCachePolicy(environment, { temporaryParent: root, layerName, repositoryRoot });
    const owned = await runtime.createLayerTemporaryDirectory(root); assert.ok(owned); layers.push(owned);
    assert.deepEqual(await fs.readdir(owned.directory), [], "each invocation begins cold");
    const env = runtime.childCodeTransformCacheEnvironment(owned, environment, selected);
    assert.deepEqual([env.TEMP, env.TMP, env.TMPDIR], [owned.directory, owned.directory, owned.directory]);
    assert.equal(Object.keys(env).some(key => key.toUpperCase() === "TSX_DISABLE_CACHE"), false);
    return { owned, env };
  }
  return { root, write, layer };
}

async function run(env: NodeJS.ProcessEnv, file: string, args: string[] = []) {
  return execute(process.execPath, ["--import", "tsx", file, ...args],
    { cwd: server, env, windowsHide: true, timeout: 10_000, maxBuffer: 1_048_576 });
}
async function cacheNames(owned: { directory: string; compilerCacheName: string }) {
  assert.deepEqual(await fs.readdir(owned.directory), [owned.compilerCacheName], "only the recognized compiler cache may remain");
  const names = await fs.readdir(path.join(owned.directory, owned.compilerCacheName));
  assert.ok(names.length > 0, "real tsx must have populated the private transform cache");
  for (const name of names) assert.match(name, /^\d+-[a-f0-9]{40}$/);
  return names;
}
async function assertionFailure(operation: Promise<unknown>) {
  await assert.rejects(operation, error => {
    const failed = error as Error & { code?: number | string; stderr?: string };
    assert.equal(failed.code, 1); assert.match(failed.stderr ?? "", /AssertionError|ERR_ASSERTION/); return true;
  });
}

test("default QA transform cache: same path, length and mtime with different source must execute B", { timeout: 45_000 }, async t => {
  const f = await fixture(t), { owned, env } = await f.layer("quick");
  const a = 'const value: string = "A"; console.log(value);\n', b = a.replace('"A"', '"B"');
  assert.equal(Buffer.byteLength(a), Buffer.byteLength(b));
  const file = await f.write("same-source.ts", a), fixed = new Date("2020-01-01T00:00:00.000Z");
  await fs.utimes(file, fixed, fixed); const before = await fs.lstat(file, { bigint: true });
  assert.equal((await run(env, file)).stdout.trim(), "A"); const first = await cacheNames(owned);
  await f.write("same-source.ts", b); await fs.utimes(file, fixed, fixed);
  const after = await fs.lstat(file, { bigint: true });
  assert.equal(after.ino, before.ino); assert.equal(after.size, before.size); assert.equal(after.mtimeNs, before.mtimeNs);
  assert.equal((await run(env, file)).stdout.trim(), "B");
  assert.ok((await cacheNames(owned)).some(name => !first.includes(name)), "different source obtains a different transform entry");
});

test("default QA transform cache: unchanged source fresh-reads changed proof and repeated failures stay failures", { timeout: 45_000 }, async t => {
  const f = await fixture(t), { owned, env } = await f.layer("quick");
  const source = 'import assert from "node:assert/strict"; import { readFileSync } from "node:fs";\nconst value: string = readFileSync(process.argv[2], "utf8"); assert.equal(value, "OK\\n"); console.log(value.trim());\n';
  const file = await f.write("read-proof.ts", source), proof = await f.write("proof.txt", "OK\n");
  const original = await fs.readFile(file);
  assert.equal((await run(env, file, [proof])).stdout.trim(), "OK"); await cacheNames(owned);
  await f.write("proof.txt", "NO\n");
  await assertionFailure(run(env, file, [proof]));
  await assertionFailure(run(env, file, [proof]));
  assert.deepEqual(await fs.readFile(file), original, "only proof data changed, not cached source");
  assert.equal(await fs.readFile(proof, "utf8"), "NO\n"); await cacheNames(owned);
});

test("default QA transform cache: quick, repeated quick and blind use independent initially empty owned caches", { timeout: 45_000 }, async t => {
  const f = await fixture(t), file = await f.write("cold.ts", 'const marker: string = "fresh"; console.log(marker);\n');
  const quick = await f.layer("quick"), repeated = await f.layer("quick"), blind = await f.layer("blind");
  const all = [quick, repeated, blind]; assert.equal(new Set(all.map(item => item.owned.directory)).size, 3);
  assert.equal((await run(quick.env, file)).stdout.trim(), "fresh"); await cacheNames(quick.owned);
  for (const item of [repeated, blind]) assert.deepEqual(await fs.readdir(item.owned.directory), [], "other invocations cannot inherit populated cache files");
  for (const item of [repeated, blind]) { assert.equal((await run(item.env, file)).stdout.trim(), "fresh"); await cacheNames(item.owned); }
  for (const item of all) {
    const result = await runtime.cleanupLayerTemporaryDirectory(item.owned);
    assert.equal(result.confirmed, true); assert.equal(result.removed, true); assert.ok(result.compilerCacheFilesRemoved > 0);
    await assert.rejects(fs.lstat(item.owned.directory), { code: "ENOENT" });
  }
});

test("default QA transform cache: missing synthetic entry remains a nonzero startup failure with guarded cleanup", { timeout: 20_000 }, async t => {
  const f = await fixture(t), { env } = await f.layer("blind");
  await assert.rejects(run(env, path.join(f.root, "missing-entry.ts")), error => {
    const failed = error as Error & { code?: number | string; stderr?: string };
    assert.equal(failed.code, 1); assert.match(failed.stderr ?? "", /ERR_MODULE_NOT_FOUND|Cannot find module/); return true;
  });
});
