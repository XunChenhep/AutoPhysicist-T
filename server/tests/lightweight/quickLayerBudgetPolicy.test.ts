// Fixed engineering policies only; no scientific/API/Python allowance is changed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { promisify } from "node:util";
import test from "node:test";

const moduleUrl = new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href;
const runtime = await import(moduleUrl);
const execute = promisify(execFile);

test("owner decision: quick and blind are 350 s, legacy default remains 120 s; neither policy is caller-adjustable", () => {
  const quick = runtime.testLayerBudget("quick"), blind = runtime.testLayerBudget("blind");
  assert.equal(quick.TEST_LAYER_BUDGET_MS, 350_000);
  assert.equal(blind.TEST_LAYER_BUDGET_MS, 350_000);
  assert.equal(runtime.TEST_LAYER_BUDGET_MS, 120_000);
  assert.equal(runtime.QUICK_TEST_LAYER_BUDGET_MS, 350_000);
  assert.equal(runtime.BLIND_TEST_LAYER_BUDGET_MS, 350_000);
  assert.ok(Object.isFrozen(quick)); assert.ok(Object.isFrozen(blind));
  for (const elapsed of [0, 120_001, 179_999, 180_000, 180_001, 199_999, 200_000, 200_000.001, 200_001, 299_999, 300_000, 300_000.001, 300_001, 349_999, 350_000]) assert.equal(quick.layerBudgetExitCode(0, elapsed), 0);
  for (const elapsed of [350_000.001, 350_001, Number.NaN, Number.POSITIVE_INFINITY, -1]) assert.equal(quick.layerBudgetExitCode(0, elapsed), 1);
  assert.equal(blind.layerBudgetExitCode(0, 120_000), 0);
  assert.equal(blind.layerBudgetExitCode(0, 120_001), 0);
  for (const elapsed of [179_999, 180_000, 180_001, 199_999, 200_000, 200_000.001, 200_001, 299_999, 300_000, 300_000.001, 300_001, 349_999, 350_000]) assert.equal(blind.layerBudgetExitCode(0, elapsed), 0);
  for (const elapsed of [350_000.001, 350_001, Number.NaN, Number.POSITIVE_INFINITY, -1]) assert.equal(blind.layerBudgetExitCode(0, elapsed), 1);
  assert.equal(runtime.layerBudgetExitCode(0, 120_001), 1);
  for (const code of [1, 2, 7]) for (const elapsed of [0, 180_001, 200_001, 300_001, 350_000, 350_001, Number.NaN]) {
    assert.equal(quick.layerBudgetExitCode(code, elapsed), code);
    assert.equal(blind.layerBudgetExitCode(code, elapsed), code);
  }
  for (const invalid of [undefined, null, "", "__proto__", "constructor", "other", 180_000, 200_000, 300_000, 350_000])
    assert.throws(() => runtime.testLayerBudget(invalid), TypeError);
});

test("real child exits obey the fixed selected policy and retain an earlier failure", async () => {
  const environment = { ...process.env }; delete environment.NODE_TEST_CONTEXT;
  const run = async (layer: string, elapsed: number, prior: number) => {
    try {
      const result = await execute(process.execPath, ["--input-type=module", "--eval",
        `import { testLayerBudget } from ${JSON.stringify(moduleUrl)}; process.exitCode = testLayerBudget(${JSON.stringify(layer)}).layerBudgetExitCode(${prior}, ${elapsed}); console.log("fixed policy after cleanup");`],
      { env: environment, windowsHide: true, timeout: 5_000 });
      return { code: 0, stdout: result.stdout };
    } catch (error) {
      const failed = error as Error & { code?: number; stdout?: string };
      return { code: failed.code, stdout: failed.stdout };
    }
  };
  const stdout = "fixed policy after cleanup\n";
  assert.deepEqual(await run("quick", 180_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 180_001, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 180_001, 7), { code: 7, stdout });
  assert.deepEqual(await run("quick", 200_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 200_001, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 200_001, 7), { code: 7, stdout });
  assert.deepEqual(await run("quick", 300_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 300_001, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 300_001, 7), { code: 7, stdout });
  assert.deepEqual(await run("quick", 349_999, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 350_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("quick", 350_000.001, 0), { code: 1, stdout });
  assert.deepEqual(await run("quick", 350_001, 0), { code: 1, stdout });
  assert.deepEqual(await run("quick", 350_001, 7), { code: 7, stdout });
  assert.deepEqual(await run("blind", 120_001, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 180_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 180_001, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 180_001, 7), { code: 7, stdout });
  assert.deepEqual(await run("blind", 200_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 200_001, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 200_001, 7), { code: 7, stdout });
  assert.deepEqual(await run("blind", 300_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 300_001, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 300_001, 7), { code: 7, stdout });
  assert.deepEqual(await run("blind", 349_999, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 350_000, 0), { code: 0, stdout });
  assert.deepEqual(await run("blind", 350_000.001, 0), { code: 1, stdout });
  assert.deepEqual(await run("blind", 350_001, 0), { code: 1, stdout });
  assert.deepEqual(await run("blind", 350_001, 7), { code: 7, stdout });
});

test("the actual runner binds the validated layer and the hosted mode before dispatch", async () => {
  const source = await fs.readFile(new URL("../../../tools/lightweight/run-quick-layer.mjs", import.meta.url), "utf8");
  const bind = source.indexOf("const { TEST_LAYER_BUDGET_MS, layerBudgetExitCode } = testLayerBudget(layerName);");
  const list = source.indexOf('argumentsGiven.includes("--list")');
  const dispatch = source.indexOf("const stream = run(");
  const gate = source.indexOf("process.exitCode = layerBudgetExitCode(process.exitCode, elapsedMs);");
  const pool = source.indexOf('measure("pool_cleanup"'), temp = source.indexOf('measure("temporary_cleanup"');
  for (const index of [bind, list, dispatch, gate, pool, temp]) assert.ok(index >= 0);
  assert.ok(bind < list && bind < dispatch); assert.ok(pool < gate && temp < gate);
  assert.match(source, /const hostedCorrectness = process\.env\.GITHUB_ACTIONS === "true" && process\.env\.AP_LW_HOSTED_CORRECTNESS === "true";/);
  assert.match(source, /const concurrency = option \? Number\(option\.slice\("--concurrency="\.length\)\) : hostedCorrectness \? 2 : 12;/);
  assert.match(source, /const HOSTED_CORRECTNESS_BUDGET_MS = 40 \* 60_000;/);
  assert.match(source, /const budgetMs = hostedCorrectness \? HOSTED_CORRECTNESS_BUDGET_MS : TEST_LAYER_BUDGET_MS;/);
  assert.match(source, /hosted correctness budget; local timing gate not evaluated/);
  assert.equal((source.match(/testLayerBudget\(layerName\)/g) ?? []).length, 1);
  assert.equal((source.match(/process\.exitCode = layerBudgetExitCode\(process\.exitCode, elapsedMs\);/g) ?? []).length, 1);
});
