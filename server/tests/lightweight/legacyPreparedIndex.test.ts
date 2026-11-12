import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { prepareLightweightLegacyIndex } from "../../src/lightweightLegacyReads.js";
import { LegacyTaskReader, legacyRootRegistrySha256, legacySha256, type LegacyRoot } from "../../src/lightweight/legacy/taskReader.js";
import { LegacyBridge } from "../../src/lightweight/legacy/bridge.js";
import { buildLegacyRootIndex, readLegacyRootIndex, writeLegacyRootIndex, type LegacyRootIndex } from "../../src/lightweight/legacy/rootIndex.js";
import { tempDirectory } from "./helpers/taskFixture.js";

function registrySha256(roots: readonly LegacyRoot[]): string {
  return legacySha256(JSON.stringify(roots.map(root => ({ key: root.key,
    path: process.platform === "win32" ? path.resolve(root.path).toLowerCase() : path.resolve(root.path),
    snapshotSha256: root.snapshotSha256 ?? null })).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)));
}

test("registry SHA uses fixed fields, resolved paths and JS key order without changing caller entries", () => {
  const roots = Object.freeze([
    Object.freeze({ key: "a", path: path.resolve("Registry-Alpha", "..", "Registry-Beta"), snapshotSha256: "a".repeat(64), ignored: "not serialized" }),
    Object.freeze({ key: "Z", path: path.resolve("Registry-Zulu") }),
    Object.freeze({ key: "A", path: path.resolve("Registry-Capital") })
  ]);
  const before = JSON.stringify(roots);
  const canonical = [roots[2], roots[1], roots[0]].map(root => ({ key: root.key,
    path: process.platform === "win32" ? path.resolve(root.path).toLowerCase() : path.resolve(root.path),
    snapshotSha256: "snapshotSha256" in root ? root.snapshotSha256 : null }));
  assert.equal(legacyRootRegistrySha256(roots), legacySha256(JSON.stringify(canonical)));
  assert.equal(legacyRootRegistrySha256([...roots].reverse()), legacyRootRegistrySha256(roots));
  assert.equal(legacyRootRegistrySha256([]), legacySha256("[]"));
  assert.equal(JSON.stringify(roots), before);
});

test("registry SHA distinguishes directory or snapshot changes and respects platform path case", () => {
  const original = { key: "copy", path: path.resolve("Registry-Copy"), snapshotSha256: "a".repeat(64) };
  const digest = legacyRootRegistrySha256([original]);
  assert.notEqual(legacyRootRegistrySha256([{ ...original, path: path.resolve("Registry-Other") }]), digest);
  assert.notEqual(legacyRootRegistrySha256([{ ...original, snapshotSha256: "b".repeat(64) }]), digest);
  assert.notEqual(legacyRootRegistrySha256([{ key: original.key, path: original.path }]), digest);
  const upper = legacyRootRegistrySha256([{ ...original, path: original.path.toUpperCase() }]);
  if (process.platform === "win32") assert.equal(upper, digest);
  else assert.notEqual(upper, digest);
});

async function fixture(t: Parameters<typeof tempDirectory>[0]) {
  const historical = await tempDirectory(t), indexRoot = await tempDirectory(t);
  const roots = [{ key: "copy", path: historical, snapshotSha256: "a".repeat(64) }];
  const reader = new LegacyTaskReader(roots), errors: unknown[] = [];
  const flow = { service: { paths: { legacy: indexRoot }, serviceErrors: { report: async (input: { error: unknown }) => { errors.push(input.error); } } } };
  const index: LegacyRootIndex & { registrySha256: string } = { schemaVersion: 1, kind: "legacy-storage-index",
    roots: [{ key: "copy", snapshotSha256: roots[0].snapshotSha256 }], sessions: [], registrySha256: registrySha256(roots) };
  const published = await writeLegacyRootIndex(indexRoot, index, { historicalRoots: [historical] });
  return { historical, indexRoot, roots, reader, flow, errors, index, published };
}

test("prepared startup verifies exact index bytes and registry without hydrating historical science", async t => {
  const f = await fixture(t), before = await fs.readFile(f.published.path);
  f.reader.list = async () => { throw new Error("Historical scan must not run in prepared startup"); };
  f.reader.read = async () => { throw new Error("Historical science must not be hydrated in prepared startup"); };
  await prepareLightweightLegacyIndex(f.flow, f.reader, { expectedSha256: f.published.sha256 });
  assert.deepEqual(f.errors, []);
  assert.deepEqual(await fs.readFile(f.published.path), before);
  assert.deepEqual(await readLegacyRootIndex(f.indexRoot, { expectedSha256: f.published.sha256 }), f.index);
});

test("an offline index build includes the actual reader registry digest without adding directory paths", async t => {
  const f = await fixture(t);
  f.reader.list = async () => [];
  f.reader.read = async () => { throw new Error("An empty directory needs no historical hydration"); };
  const built = await buildLegacyRootIndex(f.reader);
  assert.deepEqual(built, f.index);
  assert.equal(built.registrySha256, legacyRootRegistrySha256(f.reader.roots));
  assert.equal(JSON.stringify(built).includes(JSON.stringify(f.historical).slice(1, -1)), false);
});

test("bound index mismatch is retained and reported, never rebuilt into a matching digest", async t => {
  const f = await fixture(t), changed = Buffer.from(`${JSON.stringify(f.index)}\n`);
  await fs.writeFile(f.published.path, changed);
  f.reader.list = async () => { throw new Error("No recovery rebuild is allowed"); };
  await prepareLightweightLegacyIndex(f.flow, f.reader, { expectedSha256: f.published.sha256 });
  assert.equal(f.errors.length, 1); assert.match(String(f.errors[0]), /bound SHA-256/);
  assert.deepEqual(await fs.readFile(f.published.path), changed);
});

test("prepared registry pins must match even when index bytes have the expected digest", async t => {
  const f = await fixture(t), before = await fs.readFile(f.published.path);
  const different = new LegacyTaskReader([{ ...f.roots[0], snapshotSha256: "b".repeat(64) }]);
  different.list = async () => { throw new Error("No recovery rebuild is allowed"); };
  await prepareLightweightLegacyIndex(f.flow, different, { expectedSha256: f.published.sha256 });
  assert.equal(f.errors.length, 1); assert.match(String(f.errors[0]), /registered root and snapshot pins/);
  assert.deepEqual(await fs.readFile(f.published.path), before);
});

test("prepared startup refuses a different actual path with the same root key and snapshot pin", async t => {
  const f = await fixture(t), before = await fs.readFile(f.published.path), alternate = await tempDirectory(t);
  const different = new LegacyTaskReader([{ ...f.roots[0], path: alternate }]);
  different.list = async () => { throw new Error("No recovery rebuild is allowed"); };
  different.read = async () => { throw new Error("Historical science must not be hydrated"); };
  assert.notEqual(registrySha256(different.roots), f.index.registrySha256);
  await prepareLightweightLegacyIndex(f.flow, different, { expectedSha256: f.published.sha256 });
  assert.equal(f.errors.length, 1); assert.match(String(f.errors[0]), /actual registered root registry/);
  assert.deepEqual(await fs.readFile(f.published.path), before);
});

test("an old unbound index remains readable but cannot satisfy prepared registry binding", async t => {
  const f = await fixture(t), oldIndex: LegacyRootIndex = { ...f.index };
  delete oldIndex.registrySha256;
  const old = await writeLegacyRootIndex(f.indexRoot, oldIndex, { historicalRoots: [f.historical] });
  const before = await fs.readFile(old.path);
  assert.deepEqual(await readLegacyRootIndex(f.indexRoot), oldIndex);
  f.reader.list = async () => { throw new Error("No recovery rebuild is allowed"); };
  await prepareLightweightLegacyIndex(f.flow, f.reader, { expectedSha256: old.sha256 });
  assert.equal(f.errors.length, 1); assert.match(String(f.errors[0]), /actual registered root registry/);
  assert.deepEqual(await fs.readFile(old.path), before);
});

test("a present registry digest must be a lowercase SHA-256 string, never null or unknown data", async t => {
  const f = await fixture(t);
  for (const value of [null, 1, {}, "A".repeat(64), "not-a-digest", undefined]) {
    const changed = { ...f.index, registrySha256: value };
    await fs.writeFile(f.published.path, `${JSON.stringify(changed)}\n`);
    if (value === undefined) {
      const oldIndex: LegacyRootIndex = { ...f.index };
      delete oldIndex.registrySha256;
      assert.deepEqual(await readLegacyRootIndex(f.indexRoot), oldIndex);
    }
    else await assert.rejects(readLegacyRootIndex(f.indexRoot), /unknown or damaged storage format/);
  }
});

test("the roots endpoint binds the actual registry without returning absolute directory paths", async t => {
  const f = await fixture(t), alternate = await tempDirectory(t);
  const different = new LegacyTaskReader([{ ...f.roots[0], path: alternate }]);
  f.reader.list = different.list = async () => [];
  const service = { paths: { tasks: f.indexRoot }, tasks: { now: () => "2026-10-05T00:00:00.000Z",
    defaultAuthors: async () => [], view: async () => null } };
  const left = await new LegacyBridge(f.reader, service).roots(), right = await new LegacyBridge(different, service).roots();
  assert.equal(Reflect.get(left, "registrySha256"), registrySha256(f.reader.roots));
  assert.equal(Reflect.get(right, "registrySha256"), registrySha256(different.roots));
  assert.notEqual(Reflect.get(left, "registrySha256"), Reflect.get(right, "registrySha256"));
  assert.deepEqual(left.roots, right.roots);
  for (const value of [left, right]) for (const root of [f.historical, alternate]) {
    assert.equal(JSON.stringify(value).toLowerCase().includes(root.toLowerCase()), false);
    assert.equal(JSON.stringify(value).toLowerCase().includes(root.toLowerCase().replaceAll("\\", "\\\\")), false);
  }
});

test("missing or invalid prepared binding reports a service error without producing an index", async t => {
  const f = await fixture(t), empty = await tempDirectory(t);
  const flow = { ...f.flow, service: { ...f.flow.service, paths: { legacy: empty } } };
  f.reader.list = async () => { throw new Error("No recovery rebuild is allowed"); };
  await prepareLightweightLegacyIndex(flow, f.reader, { expectedSha256: f.published.sha256 });
  assert.match(String(f.errors[0]), /missing/);
  await prepareLightweightLegacyIndex(flow, f.reader, { expectedSha256: "not-a-digest" });
  assert.match(String(f.errors[1]), /lowercase digest/);
  await assert.rejects(fs.stat(path.join(empty, "index.json")), { code: "ENOENT" });
});

test("unbound startup retains the ordinary deterministic offline rebuild behavior", async t => {
  const f = await fixture(t), before = await fs.readFile(f.published.path);
  let scans = 0;
  f.reader.list = async () => { scans++; return []; };
  await prepareLightweightLegacyIndex(f.flow, f.reader);
  assert.equal(scans, 1); assert.deepEqual(f.errors, []);
  assert.deepEqual(await fs.readFile(f.published.path), before);
});
