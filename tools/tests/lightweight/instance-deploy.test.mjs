// Real local Git/CLI engineering fixtures only. No build, service, socket,
// Native, model, research data, or mutation of the checkout's Git metadata.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const DEPLOY = fileURLToPath(new URL("../../lightweight/instance/deploy.mjs", import.meta.url));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const environment = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" };
for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete environment[key];
function git(repo, ...args) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true, timeout: 20_000, env: environment });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function fixture(t, { clone = false, detached = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-instance-explicit-commit-"));
  t.after(async () => {
    const stat = await fs.lstat(root), actual = await fs.realpath(root);
    assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
    assert.equal(path.resolve(actual).toLowerCase(), path.resolve(root).toLowerCase());
    assert.ok(path.basename(root).startsWith("ap-instance-explicit-commit-"));
    // Every fixture/junction target is inside this exclusive temporary tree.
    await fs.rm(root, { recursive: true, force: true });
  });
  const source = path.join(root, "source"); await fs.mkdir(source);
  git(source, "init", "--initial-branch=source-only");
  git(source, "config", "user.name", "Neutral fixture"); git(source, "config", "user.email", "fixture@example.invalid");
  const files = {
    "package.json": '{"type":"module"}\n',
    "server/package.json": '{"type":"module"}\n',
    "tools/release-contract.mjs": 'export async function createReleaseContract(){return {fingerprint:"neutral-fixture",sourceFileCount:5};}\n',
    "shared/local-runtime.json": '{"profileId":"neutral","frontendPort":5174,"backendPort":8788,"relayPort":9803}\n',
    "shared/local-runtime.mjs": 'export function validateLocalRuntimeProfile(value){if(!Number.isInteger(value.frontendPort))throw Error("bad runtime");}\n',
    "shared/model-capacity.mjs": 'export const MODEL_CAPACITY_POLICY={contextTokens:100,maxOutputTokens:20};\n',
  };
  for (const [relative, bytes] of Object.entries(files)) {
    const file = path.join(source, relative); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, bytes, { flag: "wx" });
  }
  git(source, "add", "."); git(source, "commit", "-m", "Neutral source-only fixture");
  const commit = git(source, "rev-parse", "HEAD");
  let repo = source;
  if (clone) { repo = path.join(root, "clean-clone"); git(root, "clone", "--no-local", source, repo); }
  if (detached) git(repo, "checkout", "--detach", commit);
  for (const relative of ["node_modules", "server/node_modules"]) await fs.mkdir(path.join(repo, relative), { recursive: true });
  return { root, repo, commit };
}
async function gitIdentity(repo) {
  return { head: await fs.readFile(path.join(repo, ".git/HEAD"), "utf8"), resolvedHead: git(repo, "rev-parse", "HEAD"),
    refs: git(repo, "for-each-ref", "--format=%(refname) %(objectname)"), index: hash(await fs.readFile(path.join(repo, ".git/index"))) };
}
function deploy(repo, commit) {
  const target = path.join(repo, "output", "new-instance");
  const result = spawnSync(process.execPath, [DEPLOY, "deploy", `--repo=${repo}`, `--target=${target}`,
    ...(commit === undefined ? [] : [`--commit=${commit}`]), "--frontend-port=5186", "--backend-port=8800", "--relay-port=9815",
    "--app-data=none", "--models=none", "--skip-build"], { encoding: "utf8", windowsHide: true, timeout: 20_000, env: environment });
  if (result.error) throw result.error;
  return { ...result, target };
}

for (const options of [{ clone: true }, { clone: true, detached: true }])
  test(`explicit commit deploys a real source-only ${options.detached ? "detached" : "clean"} clone without the optional historical branch`, async t => {
    const { repo, commit } = await fixture(t, options), before = await gitIdentity(repo);
    const result = deploy(repo, commit);
    assert.equal(result.status, 0, result.stderr);
    const record = JSON.parse(await fs.readFile(path.join(result.target, ".lightweight-instance/deploy-record.json"), "utf8"));
    assert.equal(record.commit, commit); assert.equal(record.commitRef, commit);
    assert.equal(record.lightweightFlowHead, null, "absence is honest optional metadata, not invented history");
    assert.equal(record.archive.verifiedAgainstLsTree, true); assert.equal(record.archive.files, 6);
    assert.deepEqual(record.build, { skipped: true });
    assert.deepEqual(await gitIdentity(repo), before, "deployment never creates a historical ref or changes HEAD/index/refs");
  });

test("omitted commit still requires the original default branch, even when HEAD is a valid commit", async t => {
  const { repo } = await fixture(t), before = await gitIdentity(repo), result = deploy(repo);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /refs\/heads\/lightweight-flow\^\{commit\}/);
  await assert.rejects(fs.lstat(result.target), { code: "ENOENT" });
  assert.deepEqual(await gitIdentity(repo), before);
});

for (const explicit of [false, true])
  test(`${explicit ? "explicit" : "default"} commit preserves genuine historical branch metadata when present`, async t => {
    const { repo, commit } = await fixture(t); git(repo, "branch", "lightweight-flow", commit);
    const before = await gitIdentity(repo), result = deploy(repo, explicit ? commit : undefined);
    assert.equal(result.status, 0, result.stderr);
    const record = JSON.parse(result.stdout);
    assert.equal(record.commit, commit); assert.equal(record.lightweightFlowHead, commit);
    assert.equal(record.commitRef, explicit ? commit : "refs/heads/lightweight-flow");
    assert.deepEqual(await gitIdentity(repo), before);
  });

test("invalid explicit commit remains fatal before target creation", async t => {
  const { repo } = await fixture(t), before = await gitIdentity(repo), result = deploy(repo, "missing-explicit-commit");
  assert.notEqual(result.status, 0); assert.match(result.stderr, /missing-explicit-commit\^\{commit\}/);
  await assert.rejects(fs.lstat(result.target), { code: "ENOENT" });
  assert.deepEqual(await gitIdentity(repo), before);
});

test("a corrupt optional branch is a real Git error, not branch absence", async t => {
  const { repo, commit } = await fixture(t);
  // Deliberately corrupt only this owned fixture's Git metadata; no repository refs outside the fixture are touched.
  const file = path.join(repo, ".git/refs/heads/lightweight-flow"); await fs.writeFile(file, "invalid-ref-object\n", { flag: "wx" });
  const before = await fs.readFile(file), head = await fs.readFile(path.join(repo, ".git/HEAD")), index = await fs.readFile(path.join(repo, ".git/index"));
  const result = deploy(repo, commit);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /lightweight-flow|bad ref|broken ref/);
  await assert.rejects(fs.lstat(result.target), { code: "ENOENT" });
  assert.deepEqual(await fs.readFile(file), before); assert.deepEqual(await fs.readFile(path.join(repo, ".git/HEAD")), head);
  assert.deepEqual(await fs.readFile(path.join(repo, ".git/index")), index);
});
