// Offline only: synthetic copies, the real mechanical reader/writer, miniature export,
// in-process fetch replies and PowerShell -Action config. No service or model is started.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import * as taskReader from "../../src/lightweight/legacy/taskReader.js";
import * as rootIndex from "../../src/lightweight/legacy/rootIndex.js";
import { miniatureExport } from "./helpers/blindMiniatureExport.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const repository = path.resolve(import.meta.dirname, "../../.."), blind = path.join(repository, "tools/lightweight/blind");
const legacy = await import(pathToFileURL(path.join(blind, "legacyRoots.mjs")).href);
const prepare = await import(pathToFileURL(path.join(blind, "prepare-run.mjs")).href);
const modules = { ...taskReader, ...rootIndex };
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const ID = "v4-00000000-0000-4000-8000-000000000015";
interface RootSpec { key: string; path: string; originalRoot: string; snapshot: { file: string; sha256: string } }
interface Fixture { root: string; repo: string; target: string; blindRun: string; packetsRoot: string; file: string;
  value: { schemaVersion: string; roots: RootSpec[] }; payload: Buffer; relative: string }

async function fixture(t: TestContext): Promise<Fixture> {
  const root = await tempDirectory(t), repo = path.join(root, "repository"), target = path.join(repo, "output/lightweight-validation/new-instance");
  const copy = path.join(root, "owned-copy"), relative = `sessions/${ID}/revision-0.json`;
  const payload = Buffer.from(JSON.stringify({ id: ID, revision: 0, title: "Synthetic historical record", status: "ready", stageId: "evidence_synthesis",
    createdAt: 1, lastObservedAt: 2, totalRequests: 0, artifacts: [], attempts: [], terminal: null }));
  await fs.mkdir(path.dirname(path.join(copy, relative)), { recursive: true });
  await fs.writeFile(path.join(copy, relative), payload);
  const snapshotFile = path.join(root, "frozen-copy.tsv"), snapshot = `${relative}\t${payload.length}\t${hash(payload)}\n`;
  await fs.writeFile(snapshotFile, snapshot);
  const value = { schemaVersion: legacy.LEGACY_ROOTS_MANIFEST_SCHEMA, roots: [{ key: "owned-copy", path: copy,
    originalRoot: path.join(root, "original-never-created"), snapshot: { file: snapshotFile, sha256: hash(snapshot) } }] };
  const file = path.join(root, "roots-manifest.json");
  await fs.writeFile(file, JSON.stringify(value));
  return { root, repo, target, blindRun: path.join(root, "blind-run"), packetsRoot: path.join(root, "bp-1234"), file, value, payload, relative };
}
const options = (f: Fixture) => ({ repository: f.repo, target: f.target, blindRun: f.blindRun, packetsRoot: f.packetsRoot });
const save = (f: Fixture) => fs.writeFile(f.file, JSON.stringify(f.value));
async function preparedFixture(t: TestContext) {
  const f = await fixture(t), plan = await legacy.loadLegacyRootsManifest(f.file, options(f));
  const record = await prepare.prepareInstance({ target: f.target, commit: "HEAD", "blind-run": f.blindRun, "packets-root": f.packetsRoot,
    "legacy-roots-manifest": f.file, transcripts: [path.join(f.root, "synthetic-transcripts")] }, {
    repository: f.repo, exportInstance: miniatureExport(hash("synthetic release")), legacyIndexModules: modules,
  });
  return { f, plan, record, registered: { storageReadOnly: true, roots: record.legacyRoots.index.roots, registrySha256: record.legacyRoots.index.registrySha256, locations: [] } };
}

test("explicit copy registration binds manifest and whole snapshot bytes, never reads the declared original", async t => {
  const f = await fixture(t), plan = await legacy.loadLegacyRootsManifest(f.file, options(f));
  assert.deepEqual(plan, { manifest: { file: f.file, sha256: hash(await fs.readFile(f.file)) }, roots: [{ ...f.value.roots[0], files: 1, bytes: f.payload.length }] });
  assert.equal(await fs.stat(f.value.roots[0].originalRoot).then(() => true, () => false), false);
  assert.equal(legacy.legacyRegistryEnvironment(plan), JSON.stringify([{ key: "owned-copy", path: f.value.roots[0].path, snapshotSha256: f.value.roots[0].snapshot.sha256 }]));
});

const manifestCases: Array<[string, string, (f: Fixture) => void | Promise<void>]> = [
  ["unknown top field", "LEGACY_ROOTS_MANIFEST_INVALID", f => { Object.assign(f.value, { accidental: true }); }],
  ["unknown root field", "LEGACY_ROOTS_MANIFEST_INVALID", f => { Object.assign(f.value.roots[0], { policy: "accepted" }); }],
  ["empty roots", "LEGACY_ROOTS_MANIFEST_INVALID", f => { f.value.roots = []; }],
  ["reserved main key", "LEGACY_ROOTS_MANIFEST_INVALID", f => { f.value.roots[0].key = "main"; }],
  ["duplicate keys", "LEGACY_ROOTS_MANIFEST_INVALID", f => { f.value.roots.push(structuredClone(f.value.roots[0])); }],
  ["relative copy", "LEGACY_ROOTS_UNSAFE_PATH", f => { f.value.roots[0].path = "owned-copy"; }],
  ["traversal copy", "LEGACY_ROOTS_UNSAFE_PATH", f => { f.value.roots[0].path = path.join(f.root, "extra") + path.sep + ".." + path.sep + "owned-copy"; }],
  ["network namespace", "LEGACY_ROOTS_UNSAFE_PATH", f => { f.value.roots[0].path = "\\\\server\\copy"; }],
  ["snapshot SHA changed", "LEGACY_ROOTS_SNAPSHOT_CHANGED", f => { f.value.roots[0].snapshot.sha256 = "0".repeat(64); }],
  ["copy equals original", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].originalRoot = f.value.roots[0].path; }],
  ["copy inside original", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].originalRoot = f.root; }],
  ["copy above original", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].originalRoot = path.join(f.value.roots[0].path, "nested-original"); }],
  ["known production original even with misleading declaration", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].path = path.join(f.repo, "app-data/v4"); }],
  ["copy overlaps target", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].path = f.target; }],
  ["copy overlaps blind run", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].path = f.blindRun; }],
  ["copy overlaps packet root", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].path = f.packetsRoot; }],
  ["overlapping distinct copies", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots.push({ ...structuredClone(f.value.roots[0]), key: "second", path: path.join(f.value.roots[0].path, "inner") }); }],
  ["snapshot inside copy", "LEGACY_ROOTS_OVERLAP", f => { f.value.roots[0].snapshot.file = path.join(f.value.roots[0].path, "manifest.tsv"); }],
  ["missing copy", "LEGACY_ROOTS_IO", f => { f.value.roots[0].path = path.join(f.root, "does-not-exist"); }],
  ["missing snapshot", "LEGACY_ROOTS_IO", f => { f.value.roots[0].snapshot.file = path.join(f.root, "does-not-exist.tsv"); }],
  ["changed file bytes", "LEGACY_ROOTS_COPY_CHANGED", async f => { await fs.writeFile(path.join(f.value.roots[0].path, f.relative), Buffer.alloc(f.payload.length, 65)); }],
  ["extra file", "LEGACY_ROOTS_COPY_CHANGED", async f => { await fs.writeFile(path.join(f.value.roots[0].path, "extra.bin"), Buffer.from([0, 255])); }],
  ["missing file", "LEGACY_ROOTS_COPY_CHANGED", async f => { await fs.unlink(path.join(f.value.roots[0].path, f.relative)); }],
];
for (const [name, code, change] of manifestCases) test(`registration refuses ${name} before any export or new instance write`, async t => {
  const f = await fixture(t); await change(f); await save(f); let exports = 0;
  await assert.rejects(prepare.prepareInstance({ target: f.target, commit: "HEAD", "blind-run": f.blindRun, "packets-root": f.packetsRoot,
    "legacy-roots-manifest": f.file }, { repository: f.repo, exportInstance: async () => { exports += 1; return { status: 0 }; } }), { code });
  assert.equal(exports, 0); assert.equal(await fs.stat(f.target).then(() => true, () => false), false);
  assert.equal(await fs.stat(f.blindRun).then(() => true, () => false), false);
});

for (const bad of ["../foreign", "/absolute", "folder\\file", "folder/file:stream", "duplicate", "unsorted", "partial-line", "crlf", "wrong-size"]) {
  test(`snapshot rejects ${bad} without accepting partial/unsafe input`, async t => {
    const f = await fixture(t), root = f.value.roots[0];
    const line = `${f.relative}\t${f.payload.length}\t${hash(f.payload)}\n`;
    const snapshot = bad === "duplicate" ? line + line : bad === "unsorted" ? line + `a\t0\t${hash("")}\n`
      : bad === "partial-line" ? line.trimEnd() : bad === "crlf" ? line.replace(/\n/g, "\r\n")
        : bad === "wrong-size" ? line.replace(`\t${f.payload.length}\t`, "\t01\t") : `${bad}\t0\t${hash("")}\n`;
    await fs.writeFile(root.snapshot.file, snapshot); root.snapshot.sha256 = hash(snapshot); await save(f);
    await assert.rejects(legacy.loadLegacyRootsManifest(f.file, options(f)), { code: "LEGACY_ROOTS_SNAPSHOT_INVALID" });
  });
}

test("copy junctions, ancestor redirects and hardlinks are refused without following them", async t => {
  const f = await fixture(t), copy = f.value.roots[0].path, foreign = path.join(f.root, "foreign");
  await fs.mkdir(foreign); const junction = path.join(copy, "junction");
  await fs.symlink(foreign, junction, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(legacy.loadLegacyRootsManifest(f.file, options(f)), { code: "LEGACY_ROOTS_UNSAFE_PATH" });
  await fs.unlink(junction);
  const alias = path.join(f.root, "alias"); await fs.symlink(copy, alias, process.platform === "win32" ? "junction" : "dir");
  f.value.roots[0].path = alias; await save(f);
  await assert.rejects(legacy.loadLegacyRootsManifest(f.file, options(f)), { code: "LEGACY_ROOTS_UNSAFE_PATH" });
  f.value.roots[0].path = copy; await save(f); await fs.link(path.join(copy, f.relative), path.join(foreign, "hardlink"));
  await assert.rejects(legacy.loadLegacyRootsManifest(f.file, options(f)), { code: "LEGACY_ROOTS_UNSAFE_PATH" });
});

test("prepare builds one frozen index using the actual storage reader and binds exact index bytes/service environment", async t => {
  const { f, plan, record, registered } = await preparedFixture(t);
  assert.deepEqual(await fs.readFile(path.join(f.value.roots[0].path, f.relative)), f.payload);
  const saved = await fs.readFile(record.legacyRoots.index.file), decoded = JSON.parse(saved.toString());
  assert.equal(record.legacyRoots.index.file, path.join(f.target, "app-data/lightweight/legacy/index.json"));
  assert.equal(record.legacyRoots.index.sha256, hash(saved));
  assert.equal(decoded.registrySha256, legacy.legacyPreparedRegistrySha256(legacy.legacyRegisteredRoots(plan, f.target)));
  assert.equal(record.legacyRoots.index.registrySha256, decoded.registrySha256);
  assert.deepEqual(decoded.roots, [{ key: "main", snapshotSha256: null }, { key: "owned-copy", snapshotSha256: plan.roots[0].snapshot.sha256 }]);
  assert.equal(decoded.sessions.length, 1); assert.equal(decoded.sessions[0].wireSha256, hash(f.payload));
  assert.equal(record.serviceConfig.environment[legacy.LEGACY_INDEX_ENV], hash(saved));
  assert.equal(record.serviceConfig.environment[legacy.LEGACY_ROOTS_ENV], legacy.legacyRegistryEnvironment(plan));
  assert.equal(record.legacyRoots.environmentSha256, hash(record.serviceConfig.environment[legacy.LEGACY_ROOTS_ENV]));
  assert.equal((await legacy.verifyPreparedLegacyRoots(record, registered, { repository: f.repo })).passed, true);
  const loaded = await rootIndex.readLegacyRootIndex(path.dirname(record.legacyRoots.index.file), { expectedSha256: hash(saved) });
  assert.deepEqual(loaded, decoded);
  await assert.rejects(legacy.prepareLegacyRootIndex(plan, f.target, { modules, ...options(f) }), { code: "LEGACY_INDEX_EXISTS" });
});

test("copies changed while prepare builds the directory are refused and never replaced or repaired", async t => {
  const f = await fixture(t), plan = await legacy.loadLegacyRootsManifest(f.file, options(f));
  const mutated = { ...modules, buildLegacyRootIndex: async (reader: taskReader.LegacyTaskReader) => {
    const index = await rootIndex.buildLegacyRootIndex(reader); await fs.writeFile(path.join(f.value.roots[0].path, f.relative), "changed"); return index;
  } };
  await assert.rejects(legacy.prepareLegacyRootIndex(plan, f.target, { modules: mutated, ...options(f) }), { code: "LEGACY_ROOTS_COPY_CHANGED" });
  assert.equal(await fs.readFile(path.join(f.value.roots[0].path, f.relative), "utf8"), "changed");
});

test("the exported index helper itself refuses historical/original destinations before writing", async t => {
  const f = await fixture(t), plan = await legacy.loadLegacyRootsManifest(f.file, options(f));
  for (const target of [f.value.roots[0].path, f.value.roots[0].originalRoot, path.join(f.repo, "app-data/v4")])
    await assert.rejects(legacy.prepareLegacyRootIndex(plan, target, { modules, repository: f.repo }), { code: "LEGACY_ROOTS_OVERLAP" });
  assert.equal(await fs.stat(path.join(f.value.roots[0].path, "app-data")).then(() => true, () => false), false);
  assert.equal(await fs.stat(f.value.roots[0].originalRoot).then(() => true, () => false), false);
});

test("registered malformed historical JSON stays a stored limit, not a new scientific preparation gate or repair", async t => {
  const f = await fixture(t), root = f.value.roots[0], stored = Buffer.from("{synthetic incomplete historical JSON");
  await fs.writeFile(path.join(root.path, f.relative), stored);
  const listing = `${f.relative}\t${stored.length}\t${hash(stored)}\n`;
  await fs.writeFile(root.snapshot.file, listing); root.snapshot.sha256 = hash(listing); await save(f);
  const plan = await legacy.loadLegacyRootsManifest(f.file, options(f));
  const prepared = await legacy.prepareLegacyRootIndex(plan, f.target, { modules, ...options(f) });
  const index = JSON.parse(await fs.readFile(prepared.index.file, "utf8"));
  assert.equal(index.sessions.length, 1); assert.equal(index.sessions[0].wireSha256, hash(stored));
  assert.equal(index.sessions[0].summary, null); assert.ok(index.sessions[0].limits.some((limit: { kind: string }) => limit.kind === "invalid_json"));
  assert.deepEqual(await fs.readFile(path.join(root.path, f.relative)), stored);
});

test("verification names manifest, copy, config, index and live registry disagreements without rewriting any record", async t => {
  const { f, record, registered } = await preparedFixture(t);
  const assertProblem = async (code: string, changed = record, runtime: unknown = registered) => {
    const result = await legacy.verifyPreparedLegacyRoots(changed, runtime, { repository: f.repo }); assert.equal(result.passed, false); assert.equal(result.problem.code, code);
  };
  await assertProblem("LEGACY_ROOTS_RECORD_MISSING", { ...record, legacyRoots: null });
  const altered = structuredClone(record); altered.legacyRoots.manifest.sha256 = "0".repeat(64); await assertProblem("LEGACY_ROOTS_RECORD_CHANGED", altered);
  const envChanged = structuredClone(record); envChanged.serviceConfig.environment[legacy.LEGACY_ROOTS_ENV] = "[]"; await assertProblem("LEGACY_ROOTS_ENV_CHANGED", envChanged);
  await assertProblem("LEGACY_ROOTS_RUNTIME_CHANGED", record, { storageReadOnly: true, roots: [{ key: "main", snapshotSha256: null }] });
  await assertProblem("LEGACY_ROOTS_RUNTIME_CHANGED", record, { ...registered, roots: [...registered.roots, registered.roots[0]] });
  await assertProblem("LEGACY_ROOTS_RUNTIME_CHANGED", record, { ...registered, registrySha256: undefined });
  const foreignRoots = legacy.legacyRegisteredRoots(record.legacyRoots, f.target).map((root: { key: string; path: string }) => ({ ...root, path: path.join(root.path, "same-pin-but-different-path") }));
  await assertProblem("LEGACY_ROOTS_RUNTIME_CHANGED", record, { ...registered, registrySha256: legacy.legacyPreparedRegistrySha256(foreignRoots) });
  await assertProblem("LEGACY_ROOTS_RUNTIME_UNREACHABLE", record, { error: "Synthetic EIO" });
  const indexFile = record.legacyRoots.index.file, indexBytes = await fs.readFile(indexFile);
  await fs.appendFile(indexFile, " "); await assertProblem("LEGACY_INDEX_CHANGED"); await fs.writeFile(indexFile, indexBytes);
  const configFile = record.serviceConfig.file, configBytes = await fs.readFile(configFile);
  await fs.appendFile(configFile, " "); await assertProblem("LEGACY_ROOTS_SERVICE_CONFIG_CHANGED"); await fs.writeFile(configFile, configBytes);
  await fs.writeFile(path.join(f.value.roots[0].path, f.relative), "Synthetic changed copy"); await assertProblem("LEGACY_ROOTS_COPY_CHANGED");
  assert.deepEqual(await fs.readFile(indexFile), indexBytes); assert.deepEqual(await fs.readFile(configFile), configBytes);
});

test("verify-instance conditionally reconciles the readonly running registry through injected fetch, without a service", async t => {
  const { f, record, registered } = await preparedFixture(t), requests: string[] = [];
  let runtimeRoots: unknown = registered;
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async url => {
    const route = new URL(String(url)).pathname; requests.push(route);
    const body = route === "/api/health" ? { status: "ready", projectRoot: f.target, releaseContract: { fingerprint: record.fingerprint.current } }
      : route === "/__autophysicist" ? { status: "ready", releaseContract: { fingerprint: record.fingerprint.current } }
        : route === "/__status" ? { model: record.serviceConfig.relay.model, runtimeRoot: record.serviceConfig.relay.runtime, pending: [], orphaned: [], retention: { enabled: false },
          timeouts: record.timeouts, finishReasonSidecar: { enabled: true } }
          : route === "/api/v4/workspace/config" ? { timeoutPolicy: record.timeouts, lightweightFlow: true, models: [{ id: record.serviceConfig.relay.model, model: record.serviceConfig.relay.model }] }
            : route === "/api/v4/lightweight/legacy/roots" ? runtimeRoots : null;
    assert.notEqual(body, null, "unexpected request must not escape the in-process fixture");
    return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const passed = await prepare.verifyInstance({ target: f.target }); assert.equal(passed.passed, true, JSON.stringify(passed.checks));
  assert.equal(requests.filter(route => route === "/api/v4/lightweight/legacy/roots").length, 1);
  runtimeRoots = { storageReadOnly: true, roots: [] };
  const failed = await prepare.verifyInstance({ target: f.target }); assert.equal(failed.passed, false); assert.equal(failed.checks.legacyRootsPreparedAgreement, false);
  assert.equal(failed.legacyRoots.problem.code, "LEGACY_ROOTS_RUNTIME_CHANGED");
  runtimeRoots = { ...registered, registrySha256: hash("same keys and pins, different actual path") };
  const redirected = await prepare.verifyInstance({ target: f.target });
  assert.equal(redirected.passed, false); assert.equal(redirected.legacyRoots.problem.code, "LEGACY_ROOTS_RUNTIME_CHANGED");
});

test("no manifest preserves old prepare env/record and never imports or builds the legacy directory", async t => {
  const f = await fixture(t), record = await prepare.prepareInstance({ target: f.target, commit: "HEAD", "blind-run": f.blindRun, "packets-root": f.packetsRoot,
    transcripts: [path.join(f.root, "synthetic-transcripts")] }, { repository: f.repo, exportInstance: miniatureExport(hash("synthetic release")),
    legacyIndexModules: { buildLegacyRootIndex() { throw new Error("must not be used"); } } });
  assert.equal(Object.hasOwn(record, "legacyRoots"), false);
  assert.equal(Object.hasOwn(record.serviceConfig.environment, legacy.LEGACY_ROOTS_ENV), false);
  assert.equal(Object.hasOwn(record.serviceConfig.environment, legacy.LEGACY_INDEX_ENV), false);
  assert.equal(await fs.stat(path.join(f.target, "app-data/lightweight/legacy/index.json")).then(() => true, () => false), false);
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async url => {
    const route = new URL(String(url)).pathname;
    assert.notEqual(route, "/api/v4/lightweight/legacy/roots", "unconfigured historical runs do not acquire a new deployment gate");
    const body = route === "/api/health" ? { status: "ready", projectRoot: f.target, releaseContract: { fingerprint: record.fingerprint.current } }
      : route === "/__autophysicist" ? { status: "ready", releaseContract: { fingerprint: record.fingerprint.current } }
        : route === "/__status" ? { model: record.serviceConfig.relay.model, runtimeRoot: record.serviceConfig.relay.runtime, pending: [], orphaned: [], retention: { enabled: false }, timeouts: record.timeouts, finishReasonSidecar: { enabled: true } }
          : { timeoutPolicy: record.timeouts, lightweightFlow: true, models: [{ id: record.serviceConfig.relay.model, model: record.serviceConfig.relay.model }] };
    return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const verified = await prepare.verifyInstance({ target: f.target });
  assert.equal(verified.passed, true, JSON.stringify(verified.checks)); assert.equal(Object.hasOwn(verified.checks, "legacyRootsPreparedAgreement"), false);
});

test("services -Action config removes only unconfigured legacy binding variables and retains explicit prepared values", { skip: process.platform !== "win32" && "PowerShell only", timeout: 30_000 }, async t => {
  const f = await fixture(t), instance = path.join(f.root, "config-instance");
  await fs.mkdir(path.join(instance, "shared"), { recursive: true });
  await fs.writeFile(path.join(instance, "shared/local-runtime.json"), JSON.stringify({ frontendPort: 5177, backendPort: 8791, relayPort: 9806 }));
  const configFile = path.join(f.root, "service-config.json"), serviceScript = path.join(repository, "tools/lightweight/instance/services.ps1");
  const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
  const execute = (configured: boolean) => {
    const command = `& ${quote(serviceScript)} -Action config -InstanceRoot ${quote(instance)}${configured ? ` -ServiceConfig ${quote(configFile)}` : ""} | Out-Null; `
      + "[pscustomobject]@{roots=[Environment]::GetEnvironmentVariable('AP_LW_LEGACY_ROOTS','Process');index=[Environment]::GetEnvironmentVariable('AP_LW_LEGACY_INDEX_SHA256','Process');unrelated=[Environment]::GetEnvironmentVariable('AP_SYNTHETIC_UNRELATED','Process')} | ConvertTo-Json -Compress";
    const child = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")],
      { encoding: "utf8", windowsHide: true, timeout: 10_000, env: { ...process.env, AP_LW_LEGACY_ROOTS: "ambient-unregistered", AP_LW_LEGACY_INDEX_SHA256: "ambient-unregistered", AP_SYNTHETIC_UNRELATED: "keep" } });
    assert.equal(child.status, 0, child.stderr); return JSON.parse(child.stdout.trim());
  };
  assert.deepEqual(execute(false), { roots: null, index: null, unrelated: "keep" });
  const config = { environment: prepare.blindEnvironment(), relay: { model: "synthetic", name: "synthetic", runtime: path.join(instance, "app-data/live-api/synthetic") } };
  await fs.writeFile(configFile, JSON.stringify(config));
  assert.deepEqual(execute(true), { roots: null, index: null, unrelated: "keep" });
  Object.assign(config.environment, { [legacy.LEGACY_ROOTS_ENV]: "[]", [legacy.LEGACY_INDEX_ENV]: "a".repeat(64) });
  await fs.writeFile(configFile, JSON.stringify(config));
  assert.deepEqual(execute(true), { roots: "[]", index: "a".repeat(64), unrelated: "keep" });
  assert.equal(await fs.stat(path.join(instance, ".lightweight-instance/services")).then(() => true, () => false), false);
});
