// Applied K1 canonical-derivation regression; actual results are recorded separately.
// Existing legacyTaskReader/legacyRootIndex tests retain every original 68/76 check.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { LegacyReadIoError, LegacyTaskReader, legacyCanonical, legacySha256, type LegacyObject, type LegacyTaskRead } from "../../src/lightweight/legacy/taskReader.js";
import { buildLegacyRootIndex, legacyRootIndexBytes } from "../../src/lightweight/legacy/rootIndex.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const serial = { concurrency: false, timeout: 30_000 };
const KEY = "copy", PROBE = "tiny-canonical-byte-proof-v1";
const native = (value: string) => process.platform === "win32" ? path.toNamespacedPath(value) : value;
const payload = (value = 1): LegacyObject => ({ memoProbe: PROBE, z: value, a: [2, { b: 3, a: 4 }] });
async function fixture(t: TestContext): Promise<string> {
  // Normal test-owned cleanup; no historical/source tree and no persistent fixture leakage.
  return tempDirectory(t);
}
async function write(root: string, relative: string, bytes: Buffer): Promise<string> {
  const target = path.join(root, ...relative.split("/"));
  await fs.mkdir(native(path.dirname(target)), { recursive: true });
  await fs.writeFile(native(target), bytes);
  return target;
}
async function revision(root: string, wire: LegacyObject): Promise<{ file: string; bytes: Buffer }> {
  const bytes = Buffer.from(`${JSON.stringify({ schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: wire.id,
    revision: 0, previousSha256: null, payloadSha256: legacySha256(JSON.stringify(wire)), session: wire })}\n`);
  return { file: await write(root, `sessions/${wire.id}/revision-0.json`, bytes), bytes };
}
interface Stored {
  id: string; wire: LegacyObject; wireFile: string; wireBytes: Buffer;
  blobs: { file: string; bytes: Buffer; sha256: string }[];
}
async function store(root: string, id: string, contents: LegacyObject[] = [payload(), payload()], options: {
  raws?: string[]; prefix?: unknown[]; inline?: LegacyObject[]; recorded?: string[];
} = {}): Promise<Stored> {
  const artifacts: unknown[] = [...(options.prefix ?? [])], slots: unknown[] = [];
  const blobs = new Map<string, { file: string; bytes: Buffer; sha256: string }>();
  let previousClaimSha256: string | null = null;
  for (const [number, content] of contents.entries()) {
    const bytes = Buffer.from(options.raws?.[number] ?? JSON.stringify(content)), sha256 = legacySha256(bytes);
    const ref = { schemaVersion: "v4-blob-ref-v1", sha256, byteLength: bytes.length };
    slots.push({ kind: "artifact_content", index: artifacts.length, blob: ref });
    artifacts.push({ id: `synthetic:${number}`, stageId: "reference_intake", kind: "body", author: "fixture-only",
      content: { __v4BlobSlot: number }, sha256: options.recorded?.[number] ?? legacySha256(legacyCanonical(content)) });
    if (!blobs.has(sha256)) {
      const index = blobs.size;
      assert.ok(index <= 1, "fixture writer deliberately supports no more than two distinct compact blobs");
      const claim = Buffer.from(`${JSON.stringify({ schemaVersion: "v4-blob-quota-v1", sessionId: id, index, previousSha256: previousClaimSha256, blob: ref })}\n`);
      await write(root, `blobs/${id}/claim-${index}.json`, claim);
      previousClaimSha256 = legacySha256(claim);
      blobs.set(sha256, { file: await write(root, `blobs/${id}/${sha256}.blob`, bytes), bytes, sha256 });
    }
  }
  for (const [number, content] of (options.inline ?? []).entries()) artifacts.push({ id: `inline:${number}`, stageId: "reference_intake", content,
    sha256: legacySha256(legacyCanonical(content)) });
  const wire: LegacyObject = { id, revision: 0, title: "Synthetic storage fixture", status: "paused", stageId: "reference_intake",
    createdAt: 1, lastObservedAt: 2, totalRequests: 0, terminal: null, error: "Stored synthetic failure; unchanged.", artifacts, attempts: [],
    __v4CompactStorage: { schemaVersion: "v4-compact-session-wire-v1", slots } };
  const saved = await revision(root, wire);
  return { id, wire, wireFile: saved.file, wireBytes: saved.bytes, blobs: [...blobs.values()] };
}
const reader = (root: string, hooks = false) => new LegacyTaskReader([{ key: KEY, path: root }], hooks ? { beforeRead() {} } : {});
async function reference(root: string, item: Stored): Promise<LegacyTaskRead> {
  const value = await reader(root, true).read(KEY, item.id);
  assert.ok(value);
  return value;
}
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
function observe(t: TestContext, onRead?: (file: string) => Promise<Buffer> | undefined) {
  const counts = { canonical: 0, parsed: 0, reads: [] as string[] };
  const entries = Object.entries, parse = JSON.parse, readFile = fs.readFile;
  const hasProbe = (value: unknown): boolean => !!value && typeof value === "object" && !Array.isArray(value)
    && (value as LegacyObject).memoProbe === PROBE;
  t.mock.method(Object, "entries", ((value: object) => {
    if (hasProbe(value)) counts.canonical++;
    return Reflect.apply(entries, Object, [value]);
  }) as typeof Object.entries);
  t.mock.method(JSON, "parse", ((...args: Parameters<typeof JSON.parse>) => {
    const value: unknown = Reflect.apply(parse, JSON, args);
    if (hasProbe(value)) counts.parsed++;
    return value;
  }) as typeof JSON.parse);
  t.mock.method(fs, "readFile", ((...args: unknown[]) => {
    const file = String(args[0]);
    counts.reads.push(file);
    return onRead?.(file) ?? Reflect.apply(readFile, fs, args);
  }) as typeof fs.readFile);
  return counts;
}
const blobReads = (reads: string[]) => reads.filter(file => file.endsWith(".blob"));

test("canonical candidate: per-read digest reuse keeps complete DTOs, wire bytes and independent hydrated objects", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-default"), expected = await reference(root, item);
  const active = reader(root), counts = observe(t), actual = await active.read(KEY, item.id);
  assert.deepEqual(actual, expected);
  assert.equal(counts.canonical, 1);
  assert.equal(counts.parsed, 2, "each compact slot is still freshly parsed");
  assert.equal(blobReads(counts.reads).length, 1, "only the original same-read byte cache is used");
  assert.deepEqual(actual?.wireBytes, item.wireBytes);
  assert.deepEqual(actual?.limits, []);
  const artifacts = actual!.session!.artifacts as { content: LegacyObject }[];
  assert.notStrictEqual(artifacts[0].content, artifacts[1].content);
  artifacts[0].content.z = 999;
  assert.equal(artifacts[1].content.z, 1, "parsed objects are never memoized");
  const fresh = await active.read(KEY, item.id);
  assert.deepEqual(fresh, expected);
  assert.equal(counts.canonical, 2, "default reads have no surviving pure map");
  assert.deepEqual(await fs.readFile(native(item.wireFile)), item.wireBytes);
});

test("canonical candidate: finite scope rereads every physical path and preserves public index order and bytes", serial, async t => {
  const root = await fixture(t), first = await store(root, "v4-memo-a"), second = await store(root, "v4-memo-b");
  const expected = [await reference(root, first), await reference(root, second)];
  const ordinary = reader(root), scoped = reader(root), counts = observe(t);
  const defaults = [await ordinary.read(KEY, first.id), await ordinary.read(KEY, second.id)];
  const defaultEvents = [...counts.reads];
  counts.canonical = 0; counts.parsed = 0; counts.reads.length = 0;
  const reads = await scoped.withCanonicalDerivations(async () => [await scoped.read(KEY, first.id), await scoped.read(KEY, second.id)]);
  assert.deepEqual(reads, expected);
  assert.deepEqual(reads, defaults);
  assert.deepEqual(counts.reads, defaultEvents, "all actual filesystem-read events retain their original order");
  assert.equal(blobReads(counts.reads).length, 2);
  assert.equal(counts.parsed, 4);
  assert.equal(counts.canonical, 1);
  counts.canonical = 0;
  class Observed extends LegacyTaskReader {
    calls: string[] = [];
    override async list() { this.calls.push("list"); return super.list(); }
    override async read(key: string, id: string, revision?: number) {
      this.calls.push(`read:${key}/${id}@${revision}`); return super.read(key, id, revision);
    }
  }
  const baseline = new Observed([{ key: KEY, path: root }], { beforeRead() {} });
  const baselineIndex = await buildLegacyRootIndex(baseline);
  counts.canonical = 0; counts.parsed = 0; counts.reads.length = 0;
  const indexed = new Observed([{ key: KEY, path: root }]), actualIndex = await buildLegacyRootIndex(indexed);
  assert.deepEqual(actualIndex, baselineIndex);
  assert.deepEqual(legacyRootIndexBytes(actualIndex), legacyRootIndexBytes(baselineIndex));
  assert.deepEqual(indexed.calls, baseline.calls);
  assert.deepEqual(indexed.calls, ["list", `read:${KEY}/${first.id}@0`, `read:${KEY}/${second.id}@0`]);
  assert.equal(counts.canonical, 1);
  assert.equal(counts.parsed, 4);
  assert.equal(blobReads(counts.reads).length, 2);
});

test("canonical candidate: same path rewritten under a stale claimed SHA exposes new bytes and all original limits", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-mutation"), expectedOriginal = await reference(root, item);
  const changed = Buffer.from(JSON.stringify(payload(9))), active = reader(root), counts = observe(t);
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expectedOriginal);
    assert.equal(counts.canonical, 1);
    await fs.writeFile(native(item.blobs[0].file), changed);
    const fresh = await active.read(KEY, item.id);
    assert.equal(counts.canonical, 2, "actual new byte digest misses despite the unchanged filename/declared digests");
    const expectedChanged = await reference(root, item);
    assert.deepEqual(fresh, expectedChanged, "full limitation order and multiplicity match the hook reference");
    assert.deepEqual(fresh?.limits.map(limit => limit.kind), ["blob", "blob", "blob", "blob", "artifact_sha", "artifact_sha"]);
    assert.ok(fresh?.artifacts.every(artifact => artifact.matches === false));
    assert.deepEqual((fresh!.session!.artifacts as { content: unknown }[]).map(artifact => artifact.content), [payload(9), payload(9)]);
    assert.deepEqual(fresh?.wireBytes, item.wireBytes);
    assert.deepEqual(await fs.readFile(native(item.blobs[0].file)), changed);
  });
});

test("canonical candidate: actual raw SHA, not canonical equality, ids or declared SHA, keys reuse", serial, async t => {
  const root = await fixture(t), content = payload(), raws = [JSON.stringify(content), ` ${JSON.stringify(content, null, 2)}\n`];
  const item = await store(root, "v4-memo-raw-identity", [content, content], { raws }), expected = await reference(root, item);
  assert.notEqual(item.blobs[0].sha256, item.blobs[1].sha256);
  const sameIds = await store(root, "v4-memo-other-bytes", [payload(8), payload(8)], { recorded: expected.artifacts.map(value => value.recordedSha256!) });
  const expectedOther = await reference(root, sameIds), active = reader(root), counts = observe(t);
  await active.withCanonicalDerivations(async () => {
    const first = await active.read(KEY, item.id);
    assert.deepEqual(first, expected);
    assert.equal(first?.artifacts[0].canonicalSha256, first?.artifacts[1].canonicalSha256);
    assert.equal(counts.canonical, 2, "equal canonical content with distinct raw byte SHA is a safe miss");
    const second = await active.read(KEY, sameIds.id);
    assert.deepEqual(second, expectedOther);
    assert.equal(counts.canonical, 3, "same artifact ids/claimed digests cannot authorize old content");
    assert.ok(second?.artifacts.every(artifact => artifact.matches === false));
    assert.equal(counts.parsed, 4);
    assert.equal(blobReads(counts.reads).length, 3);
  });
  for (const blob of item.blobs) assert.deepEqual(await fs.readFile(native(blob.file)), blob.bytes);
});

test("canonical candidate: original indices remain bound and inline content never borrows a compact memo identity", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-indices", [payload(1), payload(2)], { prefix: [null], inline: [payload(1)] });
  const descriptor = item.wire.__v4CompactStorage as { slots: unknown[] };
  descriptor.slots.push(structuredClone(descriptor.slots[0]));
  const saved = await revision(root, item.wire); item.wireFile = saved.file; item.wireBytes = saved.bytes;
  const expected = await reference(root, item);
  assert.ok(expected.limits.some(limit => limit.kind === "compact" && limit.message.includes("Duplicate")));
  assert.ok(expected.artifacts.every(artifact => artifact.matches === true));
  const active = reader(root), counts = observe(t);
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    assert.equal(counts.canonical, 3, "two distinct compact digests plus unshared inline derivation");
    assert.deepEqual(await active.read(KEY, item.id), expected);
    assert.equal(counts.canonical, 4, "inline artifacts recompute even when compact payload bytes match");
    assert.equal(counts.parsed, 4);
    assert.equal(blobReads(counts.reads).length, 4);
  });
});

test("canonical candidate: invalid JSON and genuine EIO never reuse a prior successful read or conceal limits", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-bad"), expected = await reference(root, item);
  let inject = false;
  const io = Object.assign(new Error("tiny-owned-read EIO"), { code: "EIO" });
  const counts = observe(t, file => inject && file.endsWith(`${item.blobs[0].sha256}.blob`) ? Promise.reject(io) : undefined);
  const active = reader(root);
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    inject = true;
    for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(active.read(KEY, item.id), error => error instanceof LegacyReadIoError && error.code === "EIO" && error.cause === io);
    inject = false;
    await fs.writeFile(native(item.blobs[0].file), "{bad");
    const invalid = await active.read(KEY, item.id), expectedInvalid = await reference(root, item);
    assert.deepEqual(invalid, expectedInvalid);
    assert.ok(invalid?.limits.some(limit => limit.kind === "compact"));
    assert.ok(invalid?.limits.some(limit => limit.kind === "artifact_sha"));
    assert.ok(Object.hasOwn(invalid!.session!, "__v4CompactStorage"));
    assert.deepEqual(await active.read(KEY, item.id), expectedInvalid, "failed parse/limits are produced again, not cached success");
    assert.equal(counts.canonical, 1, "an unusable slot never gains the previous successful blob's identity");
    await fs.writeFile(native(item.blobs[0].file), item.blobs[0].bytes);
    const repaired = await active.read(KEY, item.id);
    assert.deepEqual(repaired, expected, "fresh restored bytes can reuse only the existing pure digest");
    assert.equal(counts.canonical, 1);
    assert.equal(counts.parsed, 4, "valid slots are parsed again after EIO/invalid bytes");
  });
});

test("canonical candidate: beforeRead disables new reuse and preserves all hook events and third-read EIO", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-hooks"), events: string[] = [];
  const hooked = new LegacyTaskReader([{ key: KEY, path: root }], { beforeRead(_key, relative) { events.push(relative); } });
  const expected = [await hooked.read(KEY, item.id), await hooked.read(KEY, item.id)], expectedEvents = [...events];
  events.length = 0;
  const counts = observe(t);
  const actual = await hooked.withCanonicalDerivations(async () => [await hooked.read(KEY, item.id), await hooked.read(KEY, item.id)]);
  assert.deepEqual(actual, expected);
  assert.deepEqual(events, expectedEvents);
  assert.equal(counts.canonical, 4);
  assert.equal(counts.parsed, 4);
  assert.equal(blobReads(counts.reads).length, 8, "two slots, one claim, one distinct reference per hooked read");
  let injectedReads = 0;
  const faulty = new LegacyTaskReader([{ key: KEY, path: root }], { beforeRead(_key, relative) {
    if (relative.endsWith(".blob") && ++injectedReads === 3) throw Object.assign(new Error("third hook read"), { code: "EIO" });
  } });
  await assert.rejects(faulty.withCanonicalDerivations(() => faulty.read(KEY, item.id)), error => error instanceof LegacyReadIoError && error.code === "EIO");
  assert.equal(injectedReads, 3);
});

test("canonical candidate: nested and rejected scopes restore lifetime; maps belong to their reader", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-nesting"), expected = await reference(root, item);
  const active = reader(root), another = reader(root), counts = observe(t);
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    await active.withCanonicalDerivations(async () => {
      assert.deepEqual(await active.read(KEY, item.id), expected);
      assert.deepEqual(await active.read(KEY, item.id), expected);
    });
    assert.equal(counts.canonical, 2);
    assert.deepEqual(await active.read(KEY, item.id), expected);
    assert.equal(counts.canonical, 2, "outer scope resumes its own map after inner finally");
    assert.deepEqual(await another.read(KEY, item.id), expected);
    assert.deepEqual(await another.read(KEY, item.id), expected);
    assert.equal(counts.canonical, 4, "another reader cannot inherit this reader's map");
  });
  assert.deepEqual(await active.read(KEY, item.id), expected);
  assert.equal(counts.canonical, 5);
  const rejection = new Error("owned callback rejected");
  await assert.rejects(active.withCanonicalDerivations(async () => { await active.read(KEY, item.id); throw rejection; }), error => error === rejection);
  assert.deepEqual(await active.read(KEY, item.id), expected);
  assert.equal(counts.canonical, 7, "rejection closes the map as well as successful return");
});

test("canonical candidate: concurrent callbacks never share their pure map", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-concurrent"), expected = await reference(root, item);
  const active = reader(root), counts = observe(t), ready = deferred();
  let started = 0;
  await Promise.all([0, 1].map(() => active.withCanonicalDerivations(async () => {
    if (++started === 2) ready.resolve();
    await ready.promise;
    assert.deepEqual(await active.read(KEY, item.id), expected);
    assert.deepEqual(await active.read(KEY, item.id), expected);
  })));
  assert.equal(counts.canonical, 2);
  assert.equal(counts.parsed, 8);
  assert.equal(blobReads(counts.reads).length, 4, "no cross-public-read byte cache was introduced");
});

test("canonical candidate: an already-started read cannot repopulate an ended scope", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-inflight"), expected = await reference(root, item);
  const active = reader(root), waiting = deferred(), release = deferred(), original = fs.readFile;
  let delay = false, late!: Promise<LegacyTaskRead | null>;
  const counts = observe(t, file => delay && file.endsWith(`${item.blobs[0].sha256}.blob`) ? (async () => {
    waiting.resolve(); await release.promise; return original(native(file));
  })() : undefined);
  t.after(() => { delay = false; release.resolve(); });
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    delay = true;
    late = active.read(KEY, item.id); // captures the active scoped map synchronously, before disk awaits
  });
  await waiting.promise;
  delay = false; release.resolve();
  assert.deepEqual(await late, expected);
  assert.equal(counts.canonical, 3, "closed map neither hits nor receives either late artifact's derivation");
  assert.deepEqual(await active.read(KEY, item.id), expected);
  assert.equal(counts.canonical, 4);
  assert.equal(blobReads(counts.reads).length, 3);
});

test("canonical candidate: a read starting in a closed inherited async context owns a fresh per-read map", serial, async t => {
  const root = await fixture(t), item = await store(root, "v4-memo-late-start"), expected = await reference(root, item);
  const active = reader(root), start = deferred(), counts = observe(t);
  let late!: Promise<LegacyTaskRead | null>;
  t.after(() => start.resolve());
  await active.withCanonicalDerivations(async () => {
    late = (async () => { await start.promise; return active.read(KEY, item.id); })();
    assert.deepEqual(await active.read(KEY, item.id), expected);
  });
  start.resolve();
  assert.deepEqual(await late, expected);
  assert.equal(counts.canonical, 2, "inactive inherited context is not reactivated, and local reuse still works");
  assert.deepEqual(await active.read(KEY, item.id), expected);
  assert.equal(counts.canonical, 3);
});

test("canonical candidate: private actual helper independently enforces 4096 FIFO without a production test API or 4097 disk blobs", serial, async () => {
  // Extract only the actual constant/function AST, not a reimplementation of their algorithm.
  // This is an independent structural + pure-map boundary check, NOT the 4097-blob integration case.
  const file = fileURLToPath(new URL("../../src/lightweight/legacy/taskReader.ts", import.meta.url));
  const source = await fs.readFile(file, "utf8"), ast = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
  const declaration = ast.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
    .find(item => ts.isIdentifier(item.name) && item.name.text === "CANONICAL_DERIVATION_BOUND");
  const body = ast.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === "canonicalDigest");
  const close = ast.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === "closeDerivations");
  assert.ok(declaration?.initializer && ts.isNumericLiteral(declaration.initializer));
  assert.equal(Number(declaration.initializer.getText(ast).replaceAll("_", "")), 4096);
  assert.ok(body && ts.isFunctionDeclaration(body) && body.body);
  assert.ok(close && ts.isFunctionDeclaration(close) && close.body);
  const memoInterface = ast.statements.find(statement => ts.isInterfaceDeclaration(statement) && statement.name.text === "CanonicalDerivations");
  assert.ok(memoInterface && ts.isInterfaceDeclaration(memoInterface));
  assert.deepEqual(memoInterface.members.map(member => member.name?.getText(ast)).sort(), ["active", "digests"], "no bytes/DTO/limits/result are stored");
  let canonicalCalls = 0;
  const compiled = ts.transpileModule(`const ${declaration.getText(ast)};\n${body.getText(ast)}\n${close.getText(ast)}\n({ canonicalDigest, closeDerivations });`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const actual = runInNewContext(compiled, { legacySha256, legacyCanonical(value: unknown) { canonicalCalls++; return legacyCanonical(value); } }, { timeout: 1000 }) as {
    canonicalDigest(value: unknown, sha256: string | undefined, memo: { active: boolean; digests: Map<string, string> }): string;
    closeDerivations(memo: { active: boolean; digests: Map<string, string> }): void;
  };
  const memo = { active: true, digests: new Map<string, string>() }, keys: string[] = [];
  for (let index = 0; index <= 4096; index++) {
    const value = { tiny: index }, key = legacySha256(JSON.stringify(value)); keys.push(key);
    assert.equal(actual.canonicalDigest(value, key, memo), legacySha256(legacyCanonical(value)));
    assert.ok(memo.digests.size <= 4096);
  }
  assert.equal(memo.digests.size, 4096);
  assert.equal(memo.digests.has(keys[0]), false);
  assert.equal(memo.digests.has(keys[1]), true);
  const beforeHit = canonicalCalls;
  actual.canonicalDigest({ tiny: 1 }, keys[1], memo);
  assert.equal(canonicalCalls, beforeHit, "hit does not recompute or promote the FIFO entry");
  actual.canonicalDigest({ tiny: 0 }, keys[0], memo);
  assert.equal(canonicalCalls, beforeHit + 1);
  assert.equal(memo.digests.size, 4096);
  assert.equal(memo.digests.has(keys[1]), false);
  actual.closeDerivations(memo);
  assert.equal(memo.active, false); assert.equal(memo.digests.size, 0);
  actual.canonicalDigest({ tiny: 0 }, keys[0], memo);
  actual.canonicalDigest({ tiny: 0 }, keys[0], memo);
  assert.equal(canonicalCalls, beforeHit + 3);
  assert.equal(memo.digests.size, 0, "inactive map never repopulates");
});
