// Engineering policy, source-order and bounded Node CLI negative checks only.
// No Native/API/scientific Python, scientific fixture construction or result reuse.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const runtimeUrl = new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url);
const runtime = await import(runtimeUrl.href);
const runnerUrl = new URL("../../../tools/lightweight/run-quick-layer.mjs", import.meta.url);
const execute = promisify(execFile);
const parent = path.resolve(os.tmpdir());
const owned = Object.freeze({ directory: path.join(parent, "ap-lightweight-layer-synthetic-policy-only"), parent,
  dev: 1n, ino: 2n, compilerCacheName: "tsx-synthetic-policy-only" });
const policy = "cold-private-v1";

// Only the real blind-policy CLI fixture needs an existing external ASCII root.
// Explicit quick parents may still be Unicode/in-repository; this fixture needs
// the stricter blind boundary, not an assumption about the outer runner's TEMP.
async function externalAsciiInfrastructureParent(): Promise<string> {
  const repositoryRoot = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
  const candidates = process.platform === "win32"
    ? [path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Temp"), path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "Temp")]
    : ["/tmp", "/private/tmp", "/var/tmp"];
  for (const candidate of candidates) {
    const selected = path.resolve(candidate), relative = path.relative(repositoryRoot, selected);
    if (!/^[\x20-\x7e]+$/.test(selected)
      || !(relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))) continue;
    try { await runtime.assertPlainDirectory(selected); await fs.access(selected, constants.W_OK); return selected; }
    catch { /* Try only the next fixed OS temporary-root candidate. */ }
  }
  throw new Error("The neutral blind-policy fixture requires an existing writable plain external ASCII temporary parent.");
}

test("code-transform cache policy is absent by default and preserves disabled-cache values", () => {
  assert.equal(runtime.CODE_TRANSFORM_CACHE_POLICY, policy);
  for (const TSX_DISABLE_CACHE of [undefined, "", "0", "1"]) {
    const environment = { TSX_DISABLE_CACHE, KEEP: "unchanged" }, before = { ...environment };
    assert.equal(runtime.codeTransformCachePolicy(environment), null);
    const child = runtime.childCodeTransformCacheEnvironment(null, environment);
    assert.deepEqual(child, environment); assert.notEqual(child, environment); assert.deepEqual(environment, before);
  }
});

test("absent code-transform opt-in preserves the existing owned-TEMP environment exactly", () => {
  const environment = { TEMP: "old-temp", TMP: "old-tmp", TMPDIR: "old-tmpdir", TSX_DISABLE_CACHE: "1",
    temp: "old-lower-temp", tsx_disable_cache: "0", NODE_OPTIONS: "--no-warnings", KEEP: "unchanged" };
  assert.equal(runtime.codeTransformCachePolicy(environment, { temporaryParent: parent }), null);
  assert.deepEqual(runtime.childCodeTransformCacheEnvironment(owned, environment), runtime.childTemporaryEnvironment(owned, environment));
  assert.equal(runtime.childCodeTransformCacheEnvironment(owned, environment).TSX_DISABLE_CACHE, "1");
  assert.equal(runtime.childCodeTransformCacheEnvironment(owned, environment).tsx_disable_cache, "0");
});

test("code-transform cache opt-in accepts only the explicit known policy with an absolute parent", () => {
  assert.equal(runtime.codeTransformCachePolicy({ AP_LW_TEST_CODE_TRANSFORM_CACHE: policy }, { temporaryParent: parent }), policy);
  for (const value of ["", "0", "1", "false", "unknown", "cold-private-v2", " cold-private-v1", "cold-private-v1 "])
    assert.throws(() => runtime.codeTransformCachePolicy({ AP_LW_TEST_CODE_TRANSFORM_CACHE: value }, { temporaryParent: parent }));
  for (const temporaryParent of [null, undefined, "", "relative"])
    assert.throws(() => runtime.codeTransformCachePolicy({ AP_LW_TEST_CODE_TRANSFORM_CACHE: policy }, { temporaryParent }));
});

test("only explicit cold blind policy requires an ASCII parent outside its repository", () => {
  // Pure policy strings: no filesystem existence or host TEMP assumption.
  const asciiParent = process.platform === "win32" ? "C:\\ap-neutral-code-transform-parent" : "/ap-neutral-code-transform-parent";
  const environment = { AP_LW_TEST_CODE_TRANSFORM_CACHE: policy }, repositoryRoot = path.join(asciiParent, "synthetic-repository");
  const nonAscii = path.join(asciiParent, "名字中文");
  const options = { layerName: "blind", repositoryRoot };
  assert.equal(runtime.codeTransformCachePolicy(environment, { ...options, temporaryParent: asciiParent }), policy);
  for (const temporaryParent of [nonAscii, repositoryRoot, path.join(repositoryRoot, "child")])
    assert.throws(() => runtime.codeTransformCachePolicy(environment, { ...options, temporaryParent }));
  assert.equal(runtime.codeTransformCachePolicy(environment, { ...options, layerName: "quick", temporaryParent: nonAscii }), policy);
  assert.equal(runtime.codeTransformCachePolicy(environment, { ...options, layerName: "quick", temporaryParent: repositoryRoot }), policy);
  assert.equal(runtime.codeTransformCachePolicy({}, { ...options, temporaryParent: nonAscii }), null);
  assert.equal(runtime.codeTransformCachePolicy({}, { ...options, temporaryParent: null }), null);
});

test("explicit code-transform cache refuses missing or malformed owned TEMP before deriving a child environment", () => {
  const environment = { AP_LW_TEST_CODE_TRANSFORM_CACHE: policy, TSX_DISABLE_CACHE: "1" }, before = { ...environment };
  for (const invalid of [null, {}, { ...owned, directory: "relative" }, { ...owned, parent: path.join(parent, "different-parent") },
    { ...owned, directory: path.join(parent, "not-an-owned-layer") }, { ...owned, dev: -1n }, { ...owned, ino: NaN },
    { ...owned, compilerCacheName: undefined }])
    assert.throws(() => runtime.childCodeTransformCacheEnvironment(invalid, environment, policy));
  assert.deepEqual(environment, before);
});

test("explicit code-transform cache uses only its owned TEMP and clears every disabled-cache spelling without mutating the parent", () => {
  const environment = { AP_LW_TEST_CODE_TRANSFORM_CACHE: policy, TEMP: "old-temp", TMP: "old-tmp", TMPDIR: "old-tmpdir",
    temp: "old-lower-temp", Tmp: "old-mixed-tmp", tmpdir: "old-lower-tmpdir",
    TSX_DISABLE_CACHE: "1", tsx_disable_cache: "0", TsX_Disable_Cache: "1", NODE_OPTIONS: "--no-warnings",
    NODE_DISABLE_COMPILE_CACHE: "1", KEEP: "unchanged" };
  const before = { ...environment }, child = runtime.childCodeTransformCacheEnvironment(owned, environment, policy);
  assert.deepEqual([child.TEMP, child.TMP, child.TMPDIR], [owned.directory, owned.directory, owned.directory]);
  for (const name of ["TEMP", "TMP", "TMPDIR"])
    assert.deepEqual(Object.keys(child).filter(key => key.toUpperCase() === name), [name], "only the owned canonical binding can reach a Windows child");
  assert.equal(Object.keys(child).some(key => key.toUpperCase() === "TSX_DISABLE_CACHE"), false);
  assert.equal(child.NODE_OPTIONS, environment.NODE_OPTIONS); assert.equal(child.NODE_DISABLE_COMPILE_CACHE, "1");
  assert.equal(child.KEEP, "unchanged"); assert.equal(child.AP_LW_TEST_CODE_TRANSFORM_CACHE, policy);
  assert.deepEqual(environment, before); assert.notEqual(child, environment);
});

test("code-transform opt-in changes no scientific, fixture, result or other process flags", () => {
  const environment = { AP_LW_TEST_CODE_TRANSFORM_CACHE: policy, TSX_DISABLE_CACHE: "1", KEEP: "unchanged",
    SCIENTIFIC_INPUT: "synthetic-input-sentinel", SCIENTIFIC_RESULT: "synthetic-result-sentinel",
    FIXTURE_RESULT: "synthetic-fixture-sentinel", AP_LW_REAL_TEMPLATE_POOL: "synthetic-pool-binding",
    AP_LW_REAL_TEMPLATE_TOKEN: "synthetic-pool-token", AP_LW_REAL_TEMPLATE_MANIFEST_SHA256: "a".repeat(64) };
  const child = runtime.childCodeTransformCacheEnvironment(owned, environment, policy);
  const expected = { ...environment, TEMP: owned.directory, TMP: owned.directory, TMPDIR: owned.directory };
  delete (expected as Partial<typeof expected>).TSX_DISABLE_CACHE;
  assert.deepEqual(child, expected);
});

test("the actual runner validates cache policy before list, directory creation or dispatch and applies it only to the owned child", async () => {
  const source = await fs.readFile(runnerUrl, "utf8"), compact = source.replace(/\s+/g, "");
  const validate = compact.indexOf("codeTransformCachePolicy({...process.env,");
  const list = compact.indexOf('argumentsGiven.includes("--list")');
  const create = compact.indexOf("awaitcreateLayerTemporaryDirectory(temporaryParent)");
  const derive = compact.indexOf("childCodeTransformCacheEnvironment(ownedTemporary,");
  const dispatch = compact.indexOf("conststream=run(");
  for (const at of [validate, list, create, derive, dispatch]) assert.ok(at >= 0, "all policy boundaries must remain explicit");
  assert.ok(validate < list && list < create && create < derive && derive < dispatch);
  assert.match(source, /AP_LW_TEST_CODE_TRANSFORM_CACHE: process\.env\.AP_LW_TEST_CODE_TRANSFORM_CACHE \?\? CODE_TRANSFORM_CACHE_POLICY/);
  assert.match(source, /const env = freshPoolChildEnvironment\(realTemplatePhaseTimingEnvironment\(/);
});

test("real Node --list rejects invalid explicit cache policy or blind parent before creating anything", async t => {
  const ownedTemporary = await runtime.createLayerTemporaryDirectory(await externalAsciiInfrastructureParent());
  assert.ok(ownedTemporary);
  t.after(async () => {
    const cleanup = await runtime.cleanupLayerTemporaryDirectory(ownedTemporary);
    assert.equal(cleanup.confirmed, true, "cleanup must confirm this exact owned temporary directory");
    assert.equal(cleanup.removed, true, "only the newly owned empty child is removed");
  });
  const emptyParent = ownedTemporary.directory;
  assert.match(emptyParent, /^[\x20-\x7e]+$/, "this infrastructure fixture must retain its ASCII-only parent");
  assert.deepEqual(await fs.readdir(emptyParent), []);
  const repositoryParent = fileURLToPath(new URL("../../..", import.meta.url));
  // A Unicode checkout fails the earlier ASCII guard, before the outside-root guard.
  // The independent ASCII-only policy test above still isolates repository containment.
  const repositoryDiagnostic = /^[\x20-\x7e]+$/.test(repositoryParent) ? /outside the actual repository/ : /printable ASCII/;
  for (const [name, selectedPolicy, args, diagnostic] of [
    ["invalid policy with existing ASCII parent", "unknown-cache-policy", ["--temp-parent", emptyParent], /AP_LW_TEST_CODE_TRANSFORM_CACHE must be cold-private-v1/],
    ["explicit blind policy with repository parent", policy, ["--layer=blind", "--temp-parent", repositoryParent], repositoryDiagnostic],
    ["explicit blind policy with non-ASCII parent", policy, ["--layer=blind", "--temp-parent", path.join(emptyParent, "名字中文")], /ASCII/],
  ] as [string, string, string[], RegExp][]) await t.test(name, async () => {
    const environment: NodeJS.ProcessEnv = { ...process.env };
    for (const key of Object.keys(environment))
      if (["NODE_TEST_CONTEXT", "AP_LW_TEST_TEMP_PARENT", "AP_LW_TEST_CODE_TRANSFORM_CACHE"].includes(key.toUpperCase())) delete environment[key];
    environment.AP_LW_TEST_CODE_TRANSFORM_CACHE = selectedPolicy;
    await assert.rejects(execute(process.execPath, [fileURLToPath(runnerUrl), "--list", ...args], {
      env: environment, windowsHide: true, timeout: 5_000, maxBuffer: 1_048_576,
    }), error => {
      const failed = error as Error & { code?: number; stderr?: string };
      assert.equal(failed.code, 2); assert.match(failed.stderr ?? "", diagnostic); return true;
    });
    assert.deepEqual(await fs.readdir(emptyParent), [], "rejection must leave the original empty parent untouched");
  });
});

test("code-transform opt-in leaves concurrency, fixed budgets and guarded cleanup unchanged", async () => {
  assert.equal(runtime.TEST_LAYER_BUDGET_MS, 120_000);
  for (const layer of ["quick", "blind"]) {
    const budget = runtime.testLayerBudget(layer);
    assert.equal(budget.TEST_LAYER_BUDGET_MS, 350_000); assert.equal(budget.layerBudgetExitCode(0, 300_000), 0);
    assert.equal(budget.layerBudgetExitCode(0, 200_000), 0); assert.equal(budget.layerBudgetExitCode(0, 200_001), 0);
    assert.equal(budget.layerBudgetExitCode(0, 300_000.001), 0); assert.equal(budget.layerBudgetExitCode(0, 300_001), 0);
    assert.equal(budget.layerBudgetExitCode(0, 349_999), 0); assert.equal(budget.layerBudgetExitCode(0, 350_000), 0);
    assert.equal(budget.layerBudgetExitCode(0, 350_000.001), 1); assert.equal(budget.layerBudgetExitCode(0, 350_001), 1);
    assert.equal(budget.layerBudgetExitCode(7, 0), 7);
    assert.equal(budget.layerBudgetExitCode(7, 350_001), 7);
  }
  const source = await fs.readFile(runnerUrl, "utf8"), cleanup = source.indexOf('measure("temporary_cleanup"');
  const gate = source.indexOf("process.exitCode = layerBudgetExitCode(process.exitCode, elapsedMs);");
  assert.ok(cleanup >= 0 && cleanup < gate);
  assert.match(source, /const concurrency = option \? Number\(option\.slice\("--concurrency="\.length\)\) : hostedCorrectness \? 2 : 12;/);
  const runtimeSource = await fs.readFile(runtimeUrl, "utf8");
  assert.match(runtimeSource, /names\.length > 5_000/); assert.match(runtimeSource, /leaf\.size > 8_388_608n/);
  assert.match(runtimeSource, /rootNow\.dev !== owned\.dev \|\| rootNow\.ino !== owned\.ino/);
  assert.match(runtimeSource, /!leaf\.isFile\(\) \|\| leaf\.isSymbolicLink\(\)/);
});
