// The server test script runs the legacy suite, the lightweight quick layer and the blind layer as
// independent layers, so a failure in one never hides another's result; check runs the quick layer and
// then the blind layer. The layer runner starts every test file exactly once, in exactly one of the two
// layers, the longest files first, with one explicit blind OS-helper deadline
// fixture last (M5 recheck; blind layer split out after M8.1).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { globSync, promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const RUNNER = path.join(REPOSITORY, "tools/lightweight/run-test-layers.mjs");
const QUICK_LAYER = path.join(REPOSITORY, "tools/lightweight/run-quick-layer.mjs");

function runLayers(commands: string[]) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [RUNNER, ...commands], { encoding: "utf8", env, windowsHide: true });
}

function listLayer(...options: string[]) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [QUICK_LAYER, "--list", ...options], { encoding: "utf8", env, windowsHide: true });
}

test("run-test-layers runs every layer whatever the previous exit code, reports each, and fails when any failed", () => {
  const failing = runLayers([`node -e "process.exit(3)"`, `node -e "console.log('second layer ran')"`]);
  assert.equal(failing.status, 1, failing.stderr);
  assert.match(failing.stdout, /second layer ran/);
  assert.match(failing.stdout, /FAIL {2}exit 3/);
  assert.match(failing.stdout, /pass {2}exit 0/);
  const passing = runLayers([`node -e "process.exit(0)"`, `node -e "process.exit(0)"`]);
  assert.equal(passing.status, 0, passing.stderr);
  assert.equal(runLayers([]).status, 2);
});

test("server test runs the legacy, quick and blind layers through the runner; check keeps its legacy prefix and runs the quick layer, then the blind layer", async () => {
  const scripts = (JSON.parse(await fs.readFile(path.join(REPOSITORY, "server/package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  assert.equal(scripts.test, `node ../tools/lightweight/run-test-layers.mjs "npm run test:legacy" "npm run test:lightweight" "npm run test:lightweight-blind"`);
  assert.match(scripts["test:legacy"], /tests\/\*\.test\.ts/);
  assert.equal(scripts["test:lightweight"], "node ../tools/lightweight/run-quick-layer.mjs", "the quick layer runner expands the glob itself (no shell expansion)");
  assert.equal(scripts["test:lightweight-blind"], "node ../tools/lightweight/run-quick-layer.mjs --layer=blind", "the blind harness tests run as their own layer by the same runner");
  // workflowArchitectureContracts.test.ts asserts this prefix of the server check script.
  assert.match(scripts.check, /tsc -p tsconfig\.json --noEmit && npm --prefix \.\. run check:prompts/);
  assert.match(scripts.check, /tsc -p tests\/lightweight\/tsconfig\.json --noEmit && npm run test:lightweight && npm run test:lightweight-blind$/);
  // M6: the page-side tests (tests/lightweight/frontend, bundler resolution like the page) are type-checked by their own project.
  assert.match(scripts.check, /tsc -p tests\/lightweight\/frontend\/tsconfig\.json --noEmit && tsc -p tests\/lightweight\/tsconfig\.json --noEmit/);
});

test("the layer runner starts every lightweight test file exactly once in exactly one layer, listed longest files first and the middle by name before the explicit blind tail", async () => {
  const server = path.join(REPOSITORY, "server");
  const onDisk = globSync("tests/lightweight/**/*.test.ts", { cwd: server }).map(file => file.split(path.sep).join("/")).sort();
  const blindOnDisk = onDisk.filter(file => /^tests\/lightweight\/blind[^/]*\.test\.ts$/.test(file));
  assert.ok(blindOnDisk.length >= 10, "the blind harness tests are on disk");
  const source = await fs.readFile(QUICK_LAYER, "utf8");
  const listed = (name: string) => {
    const start = source.indexOf(`const ${name} = [`);
    assert.ok(start >= 0, `${name} is defined in tools/lightweight/run-quick-layer.mjs`);
    return [...source.slice(start, source.indexOf("];", start)).matchAll(/"([^"]+\.test\.ts)"/g)].map(match => match[1]);
  };
  const orders: Record<string, string[]> = {};
  for (const [layer, options, list] of [["quick", [], "QUICK_LONGEST_FIRST"], ["quick", ["--layer=quick"], "QUICK_LONGEST_FIRST"], ["blind", ["--layer=blind"], "BLIND_LONGEST_FIRST"]] as const) {
    const result = listLayer(...options);
    assert.equal(result.status, 0, result.stderr);
    const order = result.stdout.split(/\r?\n/).filter(Boolean);
    assert.equal(new Set(order).size, order.length, `${layer}: no file twice`);
    const longest = listed(list);
    assert.ok(longest.length >= 10, `${layer}: the longest files are listed`);
    assert.deepEqual(order.slice(0, longest.length).map(file => file.slice("tests/lightweight/".length)), longest, `${layer}: the listed files start first, in their order`);
    const last = layer === "blind" ? listed("BLIND_DEADLINE_SENSITIVE_LAST") : [];
    const rest = order.slice(longest.length, order.length - last.length);
    assert.deepEqual(rest, [...rest].sort(), `${layer}: all non-priority, non-tail files follow in name order`);
    assert.deepEqual(order.slice(order.length - last.length).map(file => file.slice("tests/lightweight/".length)), last,
      `${layer}: only the explicit deadline-sensitive files occupy the tail, in their listed order`);
    if (orders[layer]) assert.deepEqual(order, orders[layer], "--layer=quick is the default layer");
    orders[layer] = order;
  }
  assert.deepEqual([...orders.blind].sort(), blindOnDisk, "the blind layer is exactly tests/lightweight/blind*.test.ts");
  assert.ok(orders.quick.every(file => !orders.blind.includes(file)), "no file runs in both layers");
  assert.deepEqual([...orders.quick, ...orders.blind].sort(), onDisk, "every lightweight test file runs in one of the two layers, nothing else");
  const blindPriority = listed("BLIND_LONGEST_FIRST"), blindLast = listed("BLIND_DEADLINE_SENSITIVE_LAST");
  assert.equal(blindPriority.length, 23, "the existing blind priority collection is unchanged");
  assert.equal(createHash("sha256").update(JSON.stringify(blindPriority)).digest("hex"),
    "302da58aeef152ee08b990df2489f6f1cb542acc54229e31921c551e61c148a7", "all original23 blind priority names and their relative order are unchanged");
  assert.deepEqual(blindLast, ["blindCodexProcess.test.ts"], "only the existing real OS-helper deadline fixture is deferred");
  assert.ok(blindLast.every(name => !blindPriority.includes(name)), "the blind priority and explicit tail collections are disjoint");
  assert.ok(blindLast.every(name => blindOnDisk.includes(`tests/lightweight/${name}`)), "every explicit tail file exists in the original blind glob");
  assert.equal(orders.blind.at(-1), "tests/lightweight/blindCodexProcess.test.ts", "the process fixture is last in the unchanged worker queue");
  assert.equal(orders.blind.filter(file => file === "tests/lightweight/blindCodexProcess.test.ts").length, 1,
    "the deferred fixture still runs exactly once, not as a separate retry or isolated run");
  // The injection matrices, the longest files of the quick layer, all start before any file that is not listed.
  const quickListed = listed("QUICK_LONGEST_FIRST").length;
  assert.ok(onDisk.filter(file => /injectionMatrix/.test(file)).every(file => orders.quick.indexOf(file) >= 0 && orders.quick.indexOf(file) < quickListed),
    "every injection matrix file is listed (a new matrix file goes into QUICK_LONGEST_FIRST of tools/lightweight/run-quick-layer.mjs by its measured time)");
  // Retained full-layer timings identified these existing alphabetical-tail files;
  // promotion changes only their scheduling, not the old priority order or layer set.
  const measuredTailPromotions = [
    "m138ReproductionBundle.test.ts", "executionReceiptReuse.test.ts", "m125DecisionCoverage.test.ts",
    "m121CertificationClosure.test.ts", "instanceDeploy.test.ts", "frontend/usageBudget.test.ts", "toolHistoryCapacity.test.ts",
  ];
  // M272 retained timings: scheduling metadata only. Preserve the previous
  // complete92 sequence as well as the original85 and seven insertion anchors.
  const measuredReviewTailPromotions = [
    "m266JointReviewResidency.test.ts",
    "reviewJointFinalEvidence.test.ts",
    "reviewEvidenceBundle.test.ts",
    "m264NestedReadResidency.test.ts",
    "simpleChatControls.test.ts",
    "reviewContextCapacity.test.ts",
  ];
  const promoted = new Set(measuredTailPromotions), reviewPromoted = new Set(measuredReviewTailPromotions), priority = listed("QUICK_LONGEST_FIRST");
  assert.equal(priority.length, 98, "only the seven existing and six newly measured files were added to the old85 priority names");
  assert.equal(priority[0], "injectionMatrixLocalConclusion.test.ts", "the original first priority file is unchanged");
  assert.deepEqual(priority.slice(1, 1 + measuredReviewTailPromotions.length), measuredReviewTailPromotions,
    "the six measured long files start immediately after the original first file, in measured-duration order");
  assert.equal(createHash("sha256").update(JSON.stringify(priority.filter(name => !reviewPromoted.has(name)))).digest("hex"),
    "0140f0e48b1ac4e21f9c5a90ecc2c5f9773ae96896741102cd27bb9854271703", "all previous92 priority names and their relative order are unchanged");
  assert.deepEqual(priority.filter(name => promoted.has(name)), measuredTailPromotions, "measured promotions retain their reviewed relative order");
  assert.equal(createHash("sha256").update(JSON.stringify(priority.filter(name => !promoted.has(name) && !reviewPromoted.has(name)))).digest("hex"),
    "c83edf6aaaafc2ddf7a49a37ce5d6e58bb4b9020380b91c8112d653fb5f83160", "the original85 priority names and relative order are unchanged");
  for (const [group, before] of [
    [["m138ReproductionBundle.test.ts"], "redo.test.ts"],
    [["executionReceiptReuse.test.ts", "m125DecisionCoverage.test.ts", "m121CertificationClosure.test.ts"], "injectionMatrixRecordsSummary.test.ts"],
    [["instanceDeploy.test.ts", "frontend/usageBudget.test.ts"], "pythonTools.test.ts"],
    [["toolHistoryCapacity.test.ts"], "flowDefinition.test.ts"],
  ] as const) {
    const anchor = priority.indexOf(before);
    assert.ok(anchor >= group.length, `${before}: reviewed insertion anchor exists`);
    assert.deepEqual(priority.slice(anchor - group.length, anchor), [...group], `${before}: measured files start immediately before their reviewed group`);
  }
  const quickNames = orders.quick.map(file => file.slice("tests/lightweight/".length));
  assert.ok(measuredTailPromotions.every(name => quickNames.indexOf(name) >= 0 && quickNames.indexOf(name) < quickListed),
    "every promoted existing file starts in the priority prefix, not the alphabetical tail");
  assert.ok(measuredReviewTailPromotions.every(name => quickNames.indexOf(name) >= 0 && quickNames.indexOf(name) < quickListed),
    "all six newly measured files start in the unchanged quick layer priority prefix");
  assert.deepEqual([...orders.quick].sort(), onDisk.filter(file => !blindOnDisk.includes(file)), "quick remains exactly the existing non-blind glob collection");
  const unknown = listLayer("--layer=legacy");
  assert.equal(unknown.status, 2, "an unknown layer is refused");
  assert.match(unknown.stderr, /--layer must be one of quick, blind/);
});
