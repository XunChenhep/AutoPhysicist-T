// Offline configuration and list-only checks; no model, HTTP or fixture execution.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const runtime = await import(new URL("../../../tools/lightweight/quick-layer-defaults.mjs", import.meta.url).href);
const temporaryRuntime = await import(new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href);
const execute = promisify(execFile);
const runner = fileURLToPath(new URL("../../../tools/lightweight/run-quick-layer.mjs", import.meta.url));

test("both layers consume the checked shallow parent; only quick defaults to a current-run pool", () => {
  const parent = path.resolve(os.tmpdir());
  const selected = runtime.quickLayerOptions([], "quick", {}, parent);
  assert.deepEqual(selected, { temporaryParent: parent, sharedRealTemplates: true });
  assert.ok(Object.isFrozen(selected));
  assert.deepEqual(runtime.quickLayerOptions([], "blind", {}, parent), { temporaryParent: parent, sharedRealTemplates: false });
  assert.deepEqual(runtime.quickLayerOptions(["--no-shared-real-templates"], "quick", {}, parent), { temporaryParent: parent, sharedRealTemplates: false });
  assert.deepEqual(runtime.quickLayerOptions(["--temp-parent", parent], "quick", {}), selected);
  assert.deepEqual(runtime.quickLayerOptions(["--shared-real-templates"], "quick", {}, parent), selected);
  assert.deepEqual(runtime.quickLayerOptions([], "quick", { AP_LW_TEST_SHARED_REAL_TEMPLATES: "1" }, parent), selected);
  assert.deepEqual(runtime.quickLayerOptions([], "blind", { AP_LW_TEST_SHARED_REAL_TEMPLATES: "1" }, parent), { temporaryParent: parent, sharedRealTemplates: false });
  assert.deepEqual(runtime.quickLayerOptions(["--temp-parent", parent], "blind", {}), { temporaryParent: parent, sharedRealTemplates: false });
});

test("inline diagnosis is explicit and conflicting/malformed options fail closed", () => {
  const parent = path.resolve(os.tmpdir());
  assert.deepEqual(runtime.quickLayerOptions(["--no-shared-real-templates", "--temp-parent", parent], "quick", {}), { temporaryParent: parent, sharedRealTemplates: false });
  for (const args of [["--no-shared-real-templates=true"], ["--no-shared-real-templates", "--no-shared-real-templates"],
    ["--shared-real-templates", "--no-shared-real-templates"], ["--shared-real-templates=true"],
    ["--shared-real-templates", "--shared-real-templates"], ["--temp-parent", "relative"], ["--temp-parent"]])
    assert.throws(() => runtime.quickLayerOptions(args, "quick", {}, parent));
  for (const configured of ["", "0", "false", "2"]) assert.throws(() => runtime.quickLayerOptions([], "quick", { AP_LW_TEST_SHARED_REAL_TEMPLATES: configured }, parent));
  assert.throws(() => runtime.quickLayerOptions(["--no-shared-real-templates"], "quick", { AP_LW_TEST_SHARED_REAL_TEMPLATES: "1" }, parent));
  for (const flag of ["--no-shared-real-templates", "--shared-real-templates"]) assert.throws(() => runtime.quickLayerOptions([flag], "blind", {}, parent));
  for (const layer of ["", "other", "__proto__"]) assert.throws(() => runtime.quickLayerOptions([], layer, {}), TypeError);
  for (const invalid of ["", "relative"]) assert.throws(() => runtime.quickLayerOptions([], "quick", {}, invalid));
});

test("default shallow selection prefers the actual volume then external dirname before fixed OS sources", async () => {
  const root = path.parse(path.resolve(os.tmpdir())).root, parent = path.join(root, "synthetic-parent");
  const repositoryRoot = path.join(parent, "synthetic-repository");
  for (const rootWritable of [true, false]) {
    const inspected: string[] = [], writable: string[] = [];
    const selected: string = await temporaryRuntime.defaultLayerTemporaryParent({ repositoryRoot, platform: process.platform,
      environment: {}, homeDirectory: repositoryRoot, temporaryDirectory: path.join(repositoryRoot, "nested-TEMP"),
      inspect: async (directory: string) => { inspected.push(directory); },
      writable: async (directory: string) => { writable.push(directory); if (directory === root && !rootWritable) throw new Error("read-only-root"); } });
    assert.equal(selected, rootWritable ? root : parent);
    assert.deepEqual(inspected, rootWritable ? [root] : [root, parent]); assert.deepEqual(writable, inspected);
  }
  const fallback = process.platform === "win32" ? path.join(root, "synthetic-local", "Temp") : "/tmp";
  const inspected: string[] = [];
  const selected: string = await temporaryRuntime.defaultLayerTemporaryParent({ repositoryRoot: path.join(root, "名字中文", "repository"), platform: process.platform,
    environment: { LOCALAPPDATA: path.join(root, "synthetic-local") }, homeDirectory: path.join(root, "名字中文"), temporaryDirectory: path.join(root, "名字中文", "nested"),
    inspect: async (directory: string) => { inspected.push(directory); },
    writable: async (directory: string) => { if (directory === root) throw new Error("read-only-root"); } });
  assert.equal(selected, fallback); assert.deepEqual(inspected, [root, fallback], "Unicode dirname is not probed or used");
});

test("default selection is bounded, external ASCII and independent of Unicode or nested inherited TEMP", async () => {
  const root = path.parse(path.resolve(os.tmpdir())).root;
  const repositoryRoot = path.join(root, "synthetic-repository"), system = path.join(root, "synthetic-system");
  const inspected: string[] = [], writable: string[] = [];
  if (process.platform !== "win32") {
    for (const temporaryDirectory of [path.join(repositoryRoot, "nested-outer-TEMP"), path.join(root, "名字中文")]) {
      const inspected: string[] = [], writable: string[] = [];
      const selected: string = await temporaryRuntime.defaultLayerTemporaryParent({ repositoryRoot, platform: process.platform,
        environment: {}, homeDirectory: repositoryRoot, temporaryDirectory,
        inspect: async (directory: string) => { inspected.push(directory); if (directory !== root && directory !== "/var/tmp") throw new Error("missing-or-redirected"); },
        writable: async (directory: string) => { writable.push(directory); if (directory === root) throw new Error("read-only-root"); } });
      assert.equal(selected, "/var/tmp");
      assert.deepEqual(inspected, [root, "/tmp", "/private/tmp", "/var/tmp"]); assert.deepEqual(writable, [root, selected]);
    }
    return;
  }
  const selected: string = await temporaryRuntime.defaultLayerTemporaryParent({ repositoryRoot, platform: "win32",
    environment: { LOCALAPPDATA: path.join(root, "名字中文"), SYSTEMROOT: system }, homeDirectory: repositoryRoot,
    temporaryDirectory: path.join(repositoryRoot, "nested-outer-TEMP"),
    inspect: async (directory: string) => { inspected.push(directory); },
    writable: async (directory: string) => { writable.push(directory); if (directory === root) throw new Error("read-only-root"); } });
  assert.equal(selected, path.join(system, "Temp"));
  assert.deepEqual(inspected, [root, selected]); assert.deepEqual(writable, [root, selected]);
  assert.match(selected, /^[\x20-\x7e]+$/);
});

test("default selection tries only derived/fixed sources and refuses links, permissions, missing roots and UNC", async () => {
  const root = path.parse(path.resolve(os.tmpdir())).root, repositoryRoot = path.join(root, "synthetic-repository");
  const home = path.join(root, "synthetic-home"), local = path.join(root, "synthetic-local"), system = path.join(root, "synthetic-system");
  const attempts: string[] = [], permissions: string[] = [];
  await assert.rejects(temporaryRuntime.defaultLayerTemporaryParent({ repositoryRoot, platform: process.platform,
    environment: { LOCALAPPDATA: local, SYSTEMROOT: system }, homeDirectory: home, temporaryDirectory: path.join(repositoryRoot, "nested"),
    inspect: async (directory: string) => { attempts.push(directory); if (directory !== (process.platform === "win32" ? path.join(system, "Temp") : "/var/tmp")) throw new Error("missing-or-redirected"); },
    writable: async (directory: string) => { permissions.push(directory); throw new Error("read-only"); } }), /No existing writable plain external ASCII temporary parent/);
  assert.deepEqual(attempts, process.platform === "win32" ? [root, path.join(local, "Temp"), path.join(home, "AppData", "Local", "Temp"), path.join(system, "Temp")] : [root, "/tmp", "/private/tmp", "/var/tmp"]);
  assert.deepEqual(permissions, [process.platform === "win32" ? path.join(system, "Temp") : "/var/tmp"]);
  await assert.rejects(temporaryRuntime.defaultLayerTemporaryParent({ repositoryRoot: "relative" }), /actual repository boundary/);
  if (process.platform === "win32") {
    const touched: string[] = [];
    await assert.rejects(temporaryRuntime.defaultLayerTemporaryParent({ repositoryRoot: "\\\\synthetic-host\\share\\repository", platform: "win32", environment: {},
      homeDirectory: "relative", temporaryDirectory: "\\\\synthetic-host\\share\\Temp",
      inspect: async (directory: string) => { touched.push(directory); }, writable: async () => {} }), /No existing writable/);
    assert.deepEqual(touched, [], "UNC is refused before any filesystem probe");
  }
});

test("explicit parents win without a default substitution and invalid explicit input is not repaired", () => {
  const parent = path.resolve(os.tmpdir()), explicit = path.join(parent, "名字中文");
  assert.deepEqual(runtime.quickLayerOptions(["--temp-parent", explicit], "quick", {}, parent), { temporaryParent: explicit, sharedRealTemplates: true });
  assert.deepEqual(runtime.quickLayerOptions([], "quick", { AP_LW_TEST_TEMP_PARENT: explicit }, parent), { temporaryParent: explicit, sharedRealTemplates: true });
  assert.throws(() => runtime.quickLayerOptions(["--temp-parent", "relative"], "quick", {}, parent));
  assert.throws(() => runtime.quickLayerOptions([], "quick", { AP_LW_TEST_TEMP_PARENT: "relative" }, parent));
});

test("default, explicit pool and inline list the same full set without filesystem preparation", async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "ap-lightweight-default-list-"));
  try {
    const env: NodeJS.ProcessEnv = { ...process.env, TEMP: parent, TMP: parent, TMPDIR: parent };
    for (const key of ["NODE_TEST_CONTEXT", "AP_LW_TEST_TEMP_PARENT", "AP_LW_TEST_SHARED_REAL_TEMPLATES", "AP_LW_REAL_TEMPLATE_POOL", "AP_LW_REAL_TEMPLATE_TOKEN", "AP_LW_REAL_TEMPLATE_MANIFEST_SHA256"]) delete env[key];
    const list = async (args: string[]) => (await execute(process.execPath, [runner, "--list", ...args], { env, windowsHide: true, timeout: 5_000 })).stdout;
    const expected = await list([]);
    assert.equal(await list(["--shared-real-templates"]), expected);
    assert.equal(await list(["--no-shared-real-templates"]), expected);
    assert.match(expected, /tests\/lightweight\/injectionMatrixLocalConclusion\.test\.ts/);
    assert.match(expected, /tests\/lightweight\/quickLayerDefaults\.test\.ts/);
    const blind = await list(["--layer=blind"]);
    assert.match(blind, /tests\/lightweight\/blindCodexAbort\.test\.ts/);
    assert.doesNotMatch(blind, /quickLayerDefaults/);
    assert.deepEqual(await fs.readdir(parent), []);
  } finally {
    // Remove only the empty mkdtemp directory owned by this test; never recurse.
    await fs.rmdir(parent);
  }
});

test("reserved outer pool bindings of any case are removed only from child env, including an actual Windows child", async () => {
  const reserved = ["AP_LW_REAL_TEMPLATE_POOL", "AP_LW_REAL_TEMPLATE_TOKEN", "AP_LW_REAL_TEMPLATE_MANIFEST_SHA256", "AP_LW_TEST_SHARED_REAL_TEMPLATES"];
  const input: NodeJS.ProcessEnv = { ...process.env, KEEP_DEFAULT_POOL_TEST: "unchanged" };
  for (const key of reserved) for (const spelling of [key, key.toLowerCase(), key.replace("AP_LW", "Ap_Lw")]) input[spelling] = "outer binding must not reach this child";
  const before = { ...input }, child = runtime.freshPoolChildEnvironment(input);
  assert.deepEqual(input, before); assert.equal(child.KEEP_DEFAULT_POOL_TEST, "unchanged");
  assert.equal(Object.keys(child).some(key => reserved.includes(key.toUpperCase())), false);
  delete child.NODE_TEST_CONTEXT;
  const result = await execute(process.execPath, ["--input-type=module", "--eval", `console.log(JSON.stringify(${JSON.stringify(reserved)}.map(key => process.env[key] ?? null)))`],
    { env: child, windowsHide: true, timeout: 5_000 });
  assert.deepEqual(JSON.parse(result.stdout), [null, null, null, null]);
});

test("pool option binding is before list, ownership/preparation after list, and all cleanup precedes the fixed gate", async () => {
  const source = await fs.readFile(runner, "utf8");
  const binding = source.indexOf("quickLayerOptions(argumentsGiven, layerName, process.env, defaultParent)");
  const list = source.indexOf('argumentsGiven.includes("--list")');
  const temporary = source.indexOf("await createLayerTemporaryDirectory(temporaryParent)");
  const pool = source.indexOf("await createRealTemplatePool(ownedTemporary, token)");
  const gate = source.indexOf("process.exitCode = layerBudgetExitCode(process.exitCode, elapsedMs);");
  const cleanup = source.indexOf('measure("temporary_cleanup"');
  const started = source.indexOf("const started = Date.now();");
  const select = source.indexOf("await defaultLayerTemporaryParent({ repositoryRoot })");
  assert.match(source, /const env = freshPoolChildEnvironment\(realTemplatePhaseTimingEnvironment\(/);
  for (const index of [binding, list, temporary, pool, cleanup, gate]) assert.ok(index >= 0);
  assert.ok(binding < list && list < temporary && temporary < pool);
  assert.ok(cleanup < gate);
  assert.ok(started >= 0 && started < select && select < binding, "default selection remains inside the complete layer gate");
  assert.match(source, /const concurrency = option \? Number\(option\.slice\("--concurrency="\.length\)\) : hostedCorrectness \? 2 : 12;/);
});
