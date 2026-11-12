import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { RELEASE_OUTPUTS, RELEASE_SOURCE_FILES, RELEASE_SOURCE_ROOTS, createReleaseContract,
  prepareReleaseContract, checkReleaseContract, checkBuiltReleaseContract, renderReleaseOutputs } from "../release-contract.mjs";
import { ReleaseContractMismatchError, assertReleaseCompatibility, validateReleaseContract } from "../../shared/release-contract.mjs";

const actualRoot = fileURLToPath(new URL("../..", import.meta.url));
async function fixture(t, lineEnding = "\n") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "autophysicist-release-test-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("autophysicist-release-test-"));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  for (const name of RELEASE_SOURCE_ROOTS) await fs.mkdir(path.join(root, name), { recursive: true });
  for (const name of RELEASE_SOURCE_FILES) {
    const text = name.endsWith("package.json") ? '{"type":"module","version":"0.1.0"}\n'
      : name.endsWith(".json") ? '{"fixture":true}\n' : "fixture source\n";
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    const bytes = name.endsWith(".exe") ? Buffer.from([0x4d, 0x5a, 0, 13, 10]) : text.replace(/\n/g, lineEnding);
    await fs.writeFile(path.join(root, name), bytes);
  }
  const capacity = await fs.readFile(path.join(actualRoot, "shared/model-capacity.mjs"), "utf8");
  await fs.writeFile(path.join(root, "shared/model-capacity.mjs"), capacity.replace(/\r\n?/g, "\n").replace(/\n/g, lineEnding));
  await fs.writeFile(path.join(root, "src/feature.ts"), `export const feature = true;${lineEnding}`);
  await fs.writeFile(path.join(root, "public/icon.png"), Buffer.from([0, 1, 13, 10, 255]));
  return root;
}

test("release identities are deterministic across relocated LF and CRLF checkouts", async t => {
  const first = await fixture(t), second = await fixture(t, "\r\n");
  const expected = await createReleaseContract(first);
  assert.deepEqual(await createReleaseContract(second), expected);
  assert.equal(validateReleaseContract(expected), true);
  assert.equal(expected.modelCapacity.contextTokens, 1_000_000);
  assert.equal(expected.modelCapacity.maxOutputTokens, 384_000);
  assert.equal(expected.modelCapacity.safetyTokens, 32_000);
  await fs.mkdir(path.join(first, "data")); await fs.mkdir(path.join(first, "app-data"));
  await fs.mkdir(path.join(first, "node_modules")); await fs.mkdir(path.join(first, "output"));
  for (const name of ["data/models.json", "app-data/model-key.bin", ".env", "node_modules/local.js", "output/private.json"])
    await fs.writeFile(path.join(first, name), "synthetic-private-fixture-not-source");
  assert.deepEqual(await createReleaseContract(first), expected);
  for (const text of Object.values(renderReleaseOutputs(expected))) {
    assert.ok(!text.includes(first)); assert.ok(!text.includes(second));
    assert.doesNotMatch(text, /synthetic-private-fixture|model-key|apiKey|projectRoot/);
  }
});

test("source, workflow and capacity drift are independently visible", async t => {
  const root = await fixture(t);
  const initial = await createReleaseContract(root);
  await fs.appendFile(path.join(root, "src/feature.ts"), "export const changed = true;\n");
  const codeChanged = await createReleaseContract(root);
  assert.notEqual(codeChanged.sourceFingerprint, initial.sourceFingerprint);
  assert.equal(codeChanged.workflowFingerprint, initial.workflowFingerprint);
  assert.equal(codeChanged.capacityFingerprint, initial.capacityFingerprint);
  await fs.writeFile(path.join(root, "workflow-definition.json"), '{"fixture":"changed"}\n');
  const workflowChanged = await createReleaseContract(root);
  assert.notEqual(workflowChanged.workflowFingerprint, codeChanged.workflowFingerprint);
  const capacityPath = path.join(root, "shared/model-capacity.mjs");
  const capacityCode = await fs.readFile(capacityPath, "utf8");
  await fs.writeFile(capacityPath, capacityCode.replace("contextTokens: 1_000_000", "contextTokens: 1_100_000"));
  const capacityChanged = await createReleaseContract(root);
  assert.notEqual(capacityChanged.capacityFingerprint, workflowChanged.capacityFingerprint);
  assert.equal(capacityChanged.modelCapacity.contextTokens, 1_100_000);
});

test("generated frontend and backend snapshots are idempotent and stale source fails without rewriting", async t => {
  const root = await fixture(t);
  await assert.rejects(checkReleaseContract(root), /missing or stale/);
  const initial = await prepareReleaseContract(root);
  assert.deepEqual(await checkReleaseContract(root), initial);
  assert.deepEqual(await prepareReleaseContract(root), initial);
  const before = await fs.readFile(path.join(root, RELEASE_OUTPUTS.backend), "utf8");
  assert.match(before, /export const GENERATED_BACKEND_RELEASE_CONTRACT/);
  assert.ok(before.includes(initial.sourceFingerprint));
  assert.doesNotMatch(before, /^import /m, "compiled backend must embed its own snapshot, not read a mutable shared stamp");
  await fs.appendFile(path.join(root, "src/feature.ts"), "export const later = true;\n");
  await assert.rejects(checkReleaseContract(root), /missing or stale/);
  assert.equal(await fs.readFile(path.join(root, RELEASE_OUTPUTS.backend), "utf8"), before);
});

test("the handshake refuses missing, malformed, stale and same-hash changed-capacity identities", async t => {
  const root = await fixture(t);
  const expected = await createReleaseContract(root);
  assert.doesNotThrow(() => assertReleaseCompatibility(expected, structuredClone(expected)));
  for (const actual of [undefined, null, {}, { ...expected, fingerprint: "bad" }]) {
    assert.throws(() => assertReleaseCompatibility(expected, actual), ReleaseContractMismatchError);
  }
  assert.throws(() => assertReleaseCompatibility(expected, { ...expected, sourceFingerprint: "a".repeat(64) }), /source snapshot/);
  assert.throws(() => assertReleaseCompatibility(expected, { ...expected, workflowFingerprint: "b".repeat(64) }), /workflow definition/);
  assert.throws(() => assertReleaseCompatibility(expected, { ...expected,
    modelCapacity: { ...expected.modelCapacity, maxOutputTokens: 128_000 } }), /fixed API capacity/);
  try { assertReleaseCompatibility(expected, null); } catch (error) {
    assert.equal(error instanceof TypeError, false, "a release mismatch must not become a retryable network error");
  }
});

test("built artifacts must match each other and the exact source snapshot", async t => {
  const root = await fixture(t);
  const initial = await prepareReleaseContract(root);
  await fs.mkdir(path.join(root, "dist")); await fs.mkdir(path.join(root, "server/dist/generated"), { recursive: true });
  const compiled = path.join(root, "server/dist/generated/releaseContract.generated.js");
  await fs.writeFile(compiled, `export const GENERATED_BACKEND_RELEASE_CONTRACT = ${JSON.stringify(initial)};\n`);
  await fs.writeFile(path.join(root, "dist/release-contract.json"), JSON.stringify(initial));
  assert.deepEqual(await checkBuiltReleaseContract(root), initial);
  await fs.appendFile(path.join(root, "src/feature.ts"), "export const nextRelease = true;\n");
  const next = await prepareReleaseContract(root);
  await fs.writeFile(path.join(root, "dist/release-contract.json"), JSON.stringify(next));
  await assert.rejects(checkBuiltReleaseContract(root), /source snapshot/);
});

test("release outputs are portable tracked sources and CI uses both lockfiles without private runtime data", async () => {
  const ignore = await fs.readFile(path.join(actualRoot, ".gitignore"), "utf8");
  for (const name of Object.values(RELEASE_OUTPUTS)) assert.ok(!ignore.split(/\r?\n/).includes(name));
  for (const pattern of ["app-data/", "data/models.json", ".env", "output/"]) assert.ok(ignore.split(/\r?\n/).includes(pattern));
  const workflow = await fs.readFile(path.join(actualRoot, ".github/workflows/ci.yml"), "utf8");
  assert.match(workflow, /actions\/checkout@/); assert.match(workflow, /run: npm ci/);
  assert.match(workflow, /run: npm --prefix server ci/); assert.match(workflow, /run: npm run check:release/);
  assert.match(workflow, /run: npm run verify/); assert.match(workflow, /run: npm run check:release-build/);
});
