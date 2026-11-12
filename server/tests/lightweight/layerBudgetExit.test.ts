// Engineering exit semantics only; synthetic elapsed times are not a performance measurement.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import test from "node:test";

const moduleUrl = new URL("../../../tools/lightweight/quick-layer-runtime.mjs", import.meta.url).href;
const runtime = await import(moduleUrl);
const execute = promisify(execFile);

test("the unchanged two-minute layer gate includes its exact boundary and fails beyond it or without usable elapsed evidence", () => {
  assert.equal(runtime.TEST_LAYER_BUDGET_MS, 120_000);
  for (const elapsed of [0, 119_999, 120_000]) {
    assert.equal(runtime.layerBudgetExitCode(undefined, elapsed), 0);
    assert.equal(runtime.layerBudgetExitCode(0, elapsed), 0);
  }
  for (const elapsed of [120_000.001, 120_001, 141_500, Number.NaN, Number.POSITIVE_INFINITY, -1])
    assert.equal(runtime.layerBudgetExitCode(0, elapsed), 1);
  for (const code of [1, 2, 7]) for (const elapsed of [0, 120_001, Number.NaN])
    assert.equal(runtime.layerBudgetExitCode(code, elapsed), code, "a prior failure is never cleared or replaced");
});

test("a real child process cannot exit successfully after a synthetic over-budget result, and a prior failure stays nonzero", async () => {
  const environment = { ...process.env }; delete environment.NODE_TEST_CONTEXT;
  const run = async (elapsed: number, prior: number) => {
    try {
      const result = await execute(process.execPath, ["--input-type=module", "--eval",
        `import { layerBudgetExitCode } from ${JSON.stringify(moduleUrl)}; process.exitCode = layerBudgetExitCode(${prior}, ${elapsed}); console.log("exit applied after completion");`],
      { env: environment, windowsHide: true, timeout: 5_000 });
      return { code: 0, stdout: result.stdout };
    } catch (error) {
      const failed = error as Error & { code?: number; stdout?: string };
      return { code: failed.code, stdout: failed.stdout };
    }
  };
  assert.deepEqual(await run(120_000, 0), { code: 0, stdout: "exit applied after completion\n" });
  assert.deepEqual(await run(120_001, 0), { code: 1, stdout: "exit applied after completion\n" });
  assert.deepEqual(await run(120_001, 7), { code: 7, stdout: "exit applied after completion\n" });
});

test("the actual runner enforces the selected timing gate after both cleanup phases and exits list mode before either gate", async () => {
  const source = await fs.readFile(new URL("../../../tools/lightweight/run-quick-layer.mjs", import.meta.url), "utf8");
  assert.equal((source.match(/process\.exitCode = layerBudgetExitCode\(process\.exitCode, elapsedMs\);/g) ?? []).length, 1);
  const gate = source.indexOf("process.exitCode = layerBudgetExitCode(process.exitCode, elapsedMs);");
  const pool = source.indexOf('measure("pool_cleanup"'), temporary = source.indexOf('measure("temporary_cleanup"');
  const list = source.indexOf('argumentsGiven.includes("--list")'), started = source.indexOf("const started = Date.now();");
  const select = source.indexOf("await defaultLayerTemporaryParent({ repositoryRoot })");
  const create = source.indexOf("await createLayerTemporaryDirectory(temporaryParent)");
  const finish = source.indexOf("const finish = () => finished ??= (async () => {");
  const listEnd = source.indexOf("const files = ordered.map", list), listExit = source.indexOf("process.exit(0);", list);
  for (const index of [gate, pool, temporary, list, started, select, create, finish, listEnd, listExit]) assert.ok(index >= 0, "each actual gate/lifecycle site must exist");
  assert.equal((source.match(/const started = Date\.now\(\);/g) ?? []).length, 1);
  assert.ok(pool < gate); assert.ok(temporary < gate);
  assert.ok(started < select && select < list, "the fixed budget includes read-only default selection");
  assert.ok(list < listExit && listExit < listEnd && listEnd < create && create < finish && finish < gate);
  assert.doesNotMatch(source.slice(list, listEnd), /createLayerTemporaryDirectory|finish\(|layerBudgetExitCode/, "list exits without creation, finish or gate invocation");
  const hostedGate = source.indexOf("if (elapsedMs > budgetMs && !process.exitCode) process.exitCode = 1;");
  assert.ok(hostedGate > pool && hostedGate > temporary && hostedGate < gate);
  assert.match(source, /const budgetMs = hostedCorrectness \? HOSTED_CORRECTNESS_BUDGET_MS : TEST_LAYER_BUDGET_MS;/);
  assert.match(source, /const concurrency = option \? Number\(option\.slice\("--concurrency="\.length\)\) : hostedCorrectness \? 2 : 12;/);
});
