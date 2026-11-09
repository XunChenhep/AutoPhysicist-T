import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CAPABILITY_PATH, checkReleaseCapabilities, portableCapabilityPath, requiredCapabilitySourceFiles,
  validateReleaseCapabilityContract } from "../check-release-capabilities.mjs";
import { MODEL_CAPACITY_POLICY, MODEL_CAPACITY_INPUT_TOKENS, MODEL_CAPACITY_RESPONSE_BYTES, MODEL_CAPACITY_HTTP_JSON_BYTES } from "../../shared/model-capacity.mjs";

const actualRoot = fileURLToPath(new URL("../..", import.meta.url));
const readJson = async name => JSON.parse((await fs.readFile(path.join(actualRoot, name), "utf8")).replace(/^\uFEFF/, ""));
const contract = await readJson(CAPABILITY_PATH), workflow = await readJson("workflow-definition.json");
const capacity = { ...MODEL_CAPACITY_POLICY, inputTokens: MODEL_CAPACITY_INPUT_TOKENS,
  responseBytes: MODEL_CAPACITY_RESPONSE_BYTES, httpJsonBytes: MODEL_CAPACITY_HTTP_JSON_BYTES };
function validate(changed = contract, changedWorkflow = workflow, changedCapacity = capacity) {
  return validateReleaseCapabilityContract(changed, changedWorkflow, changedCapacity);
}
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-release-capabilities-test-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^v4-release-capabilities-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  const names = new Set([...requiredCapabilitySourceFiles(contract), contract.matrixPath,
    ...contract.capabilities.flatMap(item => (item.regressions ?? []).map(reference => reference.path))]);
  // Copy only declared public verification inputs into a new isolated fixture; no app-data or scientific journals are read.
  for (const name of names) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.copyFile(path.join(actualRoot, name), path.join(root, name));
  }
  return { root, inventory: requiredCapabilitySourceFiles(contract),
    check: options => checkReleaseCapabilities(root, { releaseSourceNames: requiredCapabilitySourceFiles(contract), ...options }) };
}

test("capability contract pins all 25 stages and core aliases without claiming behavior or scientific readiness", () => {
  assert.equal(validate(), contract);
  assert.equal(contract.stages.length, 25);
  assert.deepEqual(contract.stages.find(item => item.stageId === "idea_generation").artifactKinds, ["idea_board"]);
  assert.deepEqual(contract.stages.find(item => item.stageId === "idea_confirmation").artifactKinds, ["idea_selection"]);
  assert.deepEqual(contract.stages.find(item => item.stageId === "research_target_contract").artifactKinds, ["research_contract_bundle"]);
  assert.equal(contract.allFunctionalityComplete, false);
  assert.equal(contract.scientificReadinessEstablished, false);
  assert.equal(contract.behavioralVerification, "not_run_by_static_checker");
});

test("capability contract rejects omissions, invented aliases, upstream restoration and renamed limitations", () => {
  for (const mutate of [
    value => value.capabilities.splice(0, 1),
    value => { value.capabilities.find(item => item.id === "general_numerical_acquisition_limit").classification = "required"; },
    value => { value.capabilities.find(item => item.id === "journal_readiness_limit").status = "complete"; },
    value => value.stages.pop(),
    value => { value.stages.find(item => item.stageId === "research_target_contract").artifactKinds = ["research_target_contract"]; },
  ]) { const changed = structuredClone(contract); mutate(changed); assert.throws(() => validate(changed), /omitted|classification|claim|25/); }
  for (const mutate of [value => { value.forwardWorkflow.forbidUpstreamRoutes = false; },
    value => { value.forwardWorkflow.acceptedArtifacts = "replaceable"; }, value => { value.forwardWorkflow.finalReport.publicationReady = true; }]) {
    const changed = structuredClone(workflow); mutate(changed); assert.throws(() => validate(contract, changed), /boundary changed/);
  }
});

test("capability contract fails on either manifest or actual fixed model and request-budget drift", () => {
  const changed = structuredClone(contract); changed.fixedModelPolicy.maxOutputTokens = 128_000;
  assert.throws(() => validate(changed), /capacity.*mismatch/);
  assert.throws(() => validate(contract, workflow, { ...capacity, contextTokens: 2_000_000 }), /capacity.*mismatch/);
  const changedBudget = structuredClone(contract); changedBudget.fixedManualBudget.artifactAccess = 3;
  assert.throws(() => validate(changedBudget), /budget mismatch/);
  const changedWorkflow = structuredClone(workflow); changedWorkflow.forwardWorkflow.manualValidationLimits.taskRequests = 101;
  assert.throws(() => validate(contract, changedWorkflow), /budget mismatch/);
});

test("static capability checks cannot be relabeled all-function completion or a behavioral pass", () => {
  for (const [field, value] of [["allFunctionalityComplete", true], ["scientificReadinessEstablished", true],
    ["behavioralVerification", "passed"], ["claim", "all_original_functions_complete"]]) {
    assert.throws(() => validate({ ...contract, [field]: value }), /cannot claim/);
  }
  const changed = structuredClone(contract); changed.capabilities[0].status = "passed";
  assert.throws(() => validate(changed), /completion\/pass claim/);
});

test("capability metadata rejects host paths, private data, traversal and fake regression declarations", () => {
  for (const value of ["E:\\legacy\\src\\App.tsx", "../v3/App.tsx", "/tmp/App.tsx", "src/../App.tsx", "app-data/task.json", "output/qa/result.json", "src//App.tsx"])
    assert.throws(() => portableCapabilityPath(value), /nonportable or private/);
  assert.equal(portableCapabilityPath("server/src/v4/controller.ts"), "server/src/v4/controller.ts");
  const changed = structuredClone(contract); changed.capabilities[0].regressions[0] = { path: "README.md", testName: "all works" };
  assert.throws(() => validate(changed), /actual regression/);
});

test("actual release mapping is statically complete but does not report that referenced tests or a browser ran", async () => {
  const result = await checkReleaseCapabilities(actualRoot);
  assert.equal(result.status, "static_contract_verified");
  assert.equal(result.stageCount, 25);
  assert.equal(result.requiredCapabilities, 11);
  assert.equal(result.intentionalDifferences, 2);
  assert.equal(result.limitations, 3);
  assert.equal(result.behavioralTestsRun, false);
  assert.equal(result.browserRun, false);
  assert.equal(result.scientificReadinessEstablished, false);
});

test("mapped production files must both exist and ship in the real inventory", async t => {
  const f = await fixture(t);
  await f.check();
  await assert.rejects(f.check({ releaseSourceNames: f.inventory.filter(name => name !== "server/src/v4/sourceAcquisition.ts") }), /excluded from release inventory/);
  await fs.rename(path.join(f.root, "server/src/v4/sourceAcquisition.ts"), path.join(f.root, "server/src/v4/sourceAcquisition.ts.omitted"));
  await assert.rejects(f.check(), /missing mapped file.*sourceAcquisition/);
});

test("missing regression names, stale UI anchors and omitted checklist rows fail without invoking behavior", async t => {
  const f = await fixture(t), reference = contract.capabilities[0].regressions[0];
  const target = path.join(f.root, reference.path), original = await fs.readFile(target, "utf8");
  await fs.writeFile(target, original.replace(reference.testName, "synthetic renamed regression"));
  await assert.rejects(f.check(), /missing actual regression declaration/);
  await fs.writeFile(target, original);
  const changed = structuredClone(contract); changed.capabilities[0].ui[0].anchor = "not-a-real-UI-entrypoint";
  await fs.writeFile(path.join(f.root, CAPABILITY_PATH), JSON.stringify(changed));
  await assert.rejects(f.check(), /stale source\/route\/UI anchor/);
  await fs.writeFile(path.join(f.root, CAPABILITY_PATH), JSON.stringify(contract));
  const matrix = path.join(f.root, contract.matrixPath);
  await fs.writeFile(matrix, (await fs.readFile(matrix, "utf8")).replace("`authors`", "authors-row-omitted"));
  await assert.rejects(f.check(), /matrix omits authors/);
});

test("relocated fixture policy drift fails and check itself does not rewrite any mapped file", async t => {
  const f = await fixture(t), filename = path.join(f.root, contract.capacityPath);
  const before = await fs.readFile(filename, "utf8");
  await f.check(); assert.equal(await fs.readFile(filename, "utf8"), before);
  await fs.writeFile(filename, before.replace("contextTokens: 1_000_000", "contextTokens: 1_100_000"));
  await assert.rejects(f.check(), /capacity.*mismatch/);
  assert.equal(await fs.readFile(filename, "utf8"), before.replace("contextTokens: 1_000_000", "contextTokens: 1_100_000"));
});
