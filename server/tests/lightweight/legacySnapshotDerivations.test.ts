// Real private-file regressions for finite pure snapshot digests, not stored DTOs or read success.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { LegacyReadIoError, LegacyTaskReader, legacyCanonical, legacySha256, type LegacyObject, type LegacyTaskRead } from "../../src/lightweight/legacy/taskReader.js";
import { tempDirectory } from "./helpers/taskFixture.js";

const serial = { concurrency: false, timeout: 30_000 };
const KEY = "copy", PROBE = "tiny-snapshot-byte-proof-v1";
const native = (value: string) => process.platform === "win32" ? path.toNamespacedPath(value) : value;
const object = (value: unknown): value is LegacyObject => !!value && typeof value === "object" && !Array.isArray(value);
const payload = (value = 1): LegacyObject => ({ slotProbe: PROBE, value });
interface Blob { file: string; bytes: Buffer; sha256: string }
interface Stored { id: string; wire: LegacyObject; file: string; bytes: Buffer; blobs: Blob[] }
async function write(root: string, relative: string, bytes: Buffer): Promise<string> {
  const target = path.join(root, ...relative.split("/"));
  await fs.mkdir(native(path.dirname(target)), { recursive: true });
  await fs.writeFile(native(target), bytes);
  return target;
}
async function revision(root: string, wire: LegacyObject): Promise<{ file: string; bytes: Buffer }> {
  const bytes = Buffer.from(`${JSON.stringify({ schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: wire.id,
    revision: 0, previousSha256: null, payloadSha256: legacySha256(JSON.stringify(wire)), session: wire })}\n`);
  return { file: await write(root, `sessions/${String(wire.id)}/revision-0.json`, bytes), bytes };
}
async function store(root: string, id: string, inline = false): Promise<Stored> {
  const content = payload(), preparedInput = { ...payload(), role: "input" }, response = "response1";
  const blobs: Blob[] = [], slots: LegacyObject[] = [];
  let previous: string | null = null;
  if (!inline) for (const [number, value] of [content, response, preparedInput].entries()) {
    const bytes = Buffer.from(JSON.stringify(value)), sha256 = legacySha256(bytes), blob = { schemaVersion: "v4-blob-ref-v1", sha256, byteLength: bytes.length };
    const kinds = ["artifact_content", "attempt_response", "attempt_prepared_input"];
    slots.push({ kind: kinds[number], index: 0, blob });
    const claim = Buffer.from(`${JSON.stringify({ schemaVersion: "v4-blob-quota-v1", sessionId: id, index: number, previousSha256: previous, blob })}\n`);
    previous = legacySha256(claim);
    await write(root, `blobs/${id}/claim-${number}.json`, claim);
    blobs.push({ file: await write(root, `blobs/${id}/${sha256}.blob`, bytes), bytes, sha256 });
  }
  const wire: LegacyObject = { snapshotProbe: PROBE, id, revision: 0, title: "Stored label1", status: "paused", stageId: "reference_intake",
    createdAt: 1, lastObservedAt: 2, totalRequests: 0, terminal: null, error: "Original stored error.",
    artifacts: [{ id: "artifact-0", stageId: "reference_intake", kind: "body", author: "fixture-only", content: inline ? content : { __v4BlobSlot: 0 }, sha256: legacySha256(legacyCanonical(content)) }],
    attempts: inline ? [] : [{ id: "attempt-0", response: "v4-blob-slot:1", preparedInput: { __v4BlobSlot: 2 } }],
    ...(inline ? {} : { __v4CompactStorage: { schemaVersion: "v4-compact-session-wire-v1", slots } }) };
  return { id, wire, ...(await revision(root, wire)), blobs };
}
const reader = (root: string, hooks = false) => new LegacyTaskReader([{ key: KEY, path: root }], hooks ? { beforeRead() {} } : {});
async function reference(root: string, item: Stored): Promise<LegacyTaskRead> {
  const read = await reader(root, true).read(KEY, item.id);
  assert.ok(read);
  return read;
}
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
function observe(t: TestContext, onRead?: (file: string, actualRead: () => Promise<Buffer>) => Promise<Buffer> | undefined) {
  const counts = { snapshots: 0, wireParses: 0, slotParses: 0, native: [] as string[] };
  const clones = new WeakSet<object>(), clone = structuredClone, stringify = JSON.stringify, parse = JSON.parse;
  let enabled = true;
  t.mock.method(globalThis, "structuredClone", ((...args: Parameters<typeof structuredClone>) => {
    const result: unknown = Reflect.apply(clone, globalThis, args);
    if (object(args[0]) && args[0].snapshotProbe === PROBE && object(result)) clones.add(result);
    return result;
  }) as typeof structuredClone);
  t.mock.method(JSON, "stringify", ((...args: unknown[]) => {
    if (enabled && object(args[0]) && clones.has(args[0])) counts.snapshots++;
    return Reflect.apply(stringify, JSON, args);
  }) as typeof JSON.stringify);
  t.mock.method(JSON, "parse", ((...args: Parameters<typeof JSON.parse>) => {
    const value: unknown = Reflect.apply(parse, JSON, args);
    if (enabled) {
      if (object(value) && object(value.session) && value.session.snapshotProbe === PROBE) counts.wireParses++;
      if (object(value) && value.slotProbe === PROBE || typeof value === "string" && value.startsWith("response")) counts.slotParses++;
    }
    return value;
  }) as typeof JSON.parse);
  for (const method of ["lstat", "realpath", "readFile", "readdir"] as const) {
    const original = fs[method];
    t.mock.method(fs, method, ((...args: unknown[]) => {
      if (enabled) counts.native.push(stringify([method, args]));
      const actualRead = () => Reflect.apply(original, fs, args) as Promise<Buffer>;
      return method === "readFile" ? onRead?.(String(args[0]), actualRead) ?? actualRead() : Reflect.apply(original, fs, args);
    }) as typeof original);
  }
  return { counts, async quiet<T>(operation: () => Promise<T>): Promise<T> {
    const previous = enabled; enabled = false;
    try { return await operation(); } finally { enabled = previous; }
  } };
}
const artifacts = (read: LegacyTaskRead) => read.session!.artifacts as { content: LegacyObject }[];
const attempts = (read: LegacyTaskRead) => read.session!.attempts as { response: string; preparedInput: LegacyObject }[];

test("snapshot derivations: repeated real reads/parse/native order and independent DTOs survive a pure digest hit", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-repeat"), expected = await reference(root, item);
  const active = reader(root), observed = observe(t), counts = observed.counts;
  assert.deepEqual(await active.read(KEY, item.id), expected);
  const events = counts.native.splice(0); counts.snapshots = 0; counts.wireParses = 0; counts.slotParses = 0;
  await active.withCanonicalDerivations(async () => {
    const first = await active.read(KEY, item.id), second = await active.read(KEY, item.id);
    assert.ok(first && second);
    assert.deepEqual(first, expected); assert.deepEqual(second, expected);
    assert.equal(counts.snapshots, 1, "JSON.stringify actually ran once for the hydrated snapshot; its original output was never forged");
    assert.equal(counts.wireParses, 2); assert.equal(counts.slotParses, 6);
    assert.deepEqual(counts.native, [...events, ...events], "every original native observation is still dispatched in order");
    assert.notStrictEqual(first.session, second.session); assert.notStrictEqual(first.wire, second.wire);
    assert.notStrictEqual(first.wireBytes, second.wireBytes);
    assert.notStrictEqual(artifacts(first)[0].content, artifacts(second)[0].content);
    assert.notStrictEqual(attempts(first)[0].preparedInput, attempts(second)[0].preparedInput);
    artifacts(first)[0].content.value = 9; attempts(first)[0].preparedInput.value = 9;
    first.wire!.title = "only a returned DTO changed"; first.wireBytes[0] = 0;
    assert.equal(artifacts(second)[0].content.value, 1); assert.equal(attempts(second)[0].preparedInput.value, 1);
    assert.deepEqual(await active.read(KEY, item.id), expected, "another hit returns newly hydrated, unmodified objects");
    assert.equal(counts.snapshots, 1); assert.equal(counts.slotParses, 9);
    assert.deepEqual(counts.native, [...events, ...events, ...events]);
  });
  assert.deepEqual(await fs.readFile(native(item.file)), item.bytes);
});

test("snapshot derivations: same wire and same-size in-place artifact rewrite use actual bytes, retain limitations and still parse", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-artifact"), expected = await reference(root, item);
  const changed = Buffer.from(JSON.stringify(payload(2)));
  assert.equal(changed.length, item.blobs[0].bytes.length);
  const active = reader(root), observed = observe(t), counts = observed.counts;
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    await fs.writeFile(native(item.blobs[0].file), changed);
    const fresh = await active.read(KEY, item.id), changedReference = await observed.quiet(() => reference(root, item));
    assert.ok(fresh);
    assert.deepEqual(fresh, changedReference, "complete DTO and limitation order/multiplicity agree with the unshared hook path");
    assert.deepEqual(fresh.limits.map(limit => limit.kind), ["blob", "blob", "blob", "artifact_sha"]);
    assert.notEqual(fresh.source.snapshotSha256, expected.source.snapshotSha256);
    assert.equal(fresh.source.wireSha256, expected.source.wireSha256);
    assert.equal(artifacts(fresh)[0].content.value, 2); assert.equal(counts.snapshots, 2);
    assert.deepEqual(await active.read(KEY, item.id), changedReference);
    assert.equal(counts.snapshots, 2, "only the new actual-byte identity can now hit"); assert.equal(counts.slotParses, 9);
  });
  assert.deepEqual(await fs.readFile(native(item.file)), item.bytes, "wire/claimed SHA remained unchanged");
});

for (const changedSlot of ["response", "preparedInput"] as const) test(`snapshot derivations: ${changedSlot} actual blob changes are included in the complete identity`, serial, async t => {
  const root = await tempDirectory(t), item = await store(root, `v4-snapshot-${changedSlot}`), expected = await reference(root, item);
  const index = changedSlot === "response" ? 1 : 2;
  const changed = Buffer.from(JSON.stringify(changedSlot === "response" ? "response2" : { ...payload(2), role: "input" }));
  assert.equal(changed.length, item.blobs[index].bytes.length);
  const active = reader(root), observed = observe(t), counts = observed.counts;
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    await fs.writeFile(native(item.blobs[index].file), changed);
    const actual = await active.read(KEY, item.id), expectedChanged = await observed.quiet(() => reference(root, item));
    assert.ok(actual);
    assert.deepEqual(actual, expectedChanged); assert.equal(actual.source.wireSha256, expected.source.wireSha256);
    assert.notEqual(actual.source.snapshotSha256, expected.source.snapshotSha256);
    assert.deepEqual(actual.limits.map(limit => limit.kind), ["blob", "blob", "blob"]);
    if (changedSlot === "response") assert.equal(attempts(actual)[0].response, "response2");
    else assert.equal(attempts(actual)[0].preparedInput.value, 2);
    assert.equal(counts.snapshots, 2);
    assert.deepEqual(await active.read(KEY, item.id), expectedChanged);
    assert.equal(counts.snapshots, 2); assert.equal(counts.slotParses, 9);
  });
  assert.deepEqual(await fs.readFile(native(item.file)), item.bytes);
});

test("snapshot derivations: noncompact snapshots use actual wire bytes, not ids or recorded payload SHA", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-inline", true), expected = await reference(root, item);
  const active = reader(root), observed = observe(t), counts = observed.counts;
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected); assert.deepEqual(await active.read(KEY, item.id), expected);
    assert.equal(counts.snapshots, 1);
    item.wire.title = "Stored label2";
    const changed = await revision(root, item.wire); assert.equal(changed.bytes.length, item.bytes.length);
    const actual = await active.read(KEY, item.id), expectedChanged = await observed.quiet(() => reference(root, item));
    assert.ok(actual); assert.deepEqual(actual, expectedChanged);
    assert.notEqual(actual.source.wireSha256, expected.source.wireSha256); assert.notEqual(actual.source.snapshotSha256, expected.source.snapshotSha256);
    assert.equal(counts.snapshots, 2);
    assert.deepEqual(await active.read(KEY, item.id), expectedChanged); assert.equal(counts.snapshots, 2);
  });
});

test("snapshot derivations: corrupt descriptor/inventory/slots do not share even when old hydration removes the descriptor", serial, async t => {
  for (const variant of ["schema", "descriptor-key", "inventory", "slot-key", "duplicate", "marker", "nonobject"] as const) await t.test(variant, async sub => {
    const root = await tempDirectory(sub), item = await store(root, `v4-snapshot-descriptor-${variant}`);
    const descriptor = item.wire.__v4CompactStorage as { schemaVersion: string; slots: unknown[]; extra?: boolean };
    if (variant === "schema") descriptor.schemaVersion = "damaged";
    if (variant === "descriptor-key") descriptor.extra = true;
    if (variant === "inventory") descriptor.slots.pop();
    if (variant === "slot-key") (descriptor.slots[0] as LegacyObject).extra = true;
    if (variant === "duplicate") descriptor.slots.push(structuredClone(descriptor.slots[0]));
    if (variant === "marker") (item.wire.artifacts as { content: LegacyObject }[])[0].content.__v4BlobSlot = 99;
    if (variant === "nonobject") descriptor.slots.push(null);
    const saved = await revision(root, item.wire); item.bytes = saved.bytes;
    const expected = await reference(root, item), active = reader(root), observed = observe(sub), counts = observed.counts;
    assert.ok(expected.limits.some(limit => limit.kind === "compact"));
    if (["descriptor-key", "inventory", "slot-key"].includes(variant)) assert.equal(Object.hasOwn(expected.session!, "__v4CompactStorage"), false, "original deletion semantics are unchanged");
    await active.withCanonicalDerivations(async () => {
      assert.deepEqual(await active.read(KEY, item.id), expected); const events = [...counts.native];
      assert.deepEqual(await active.read(KEY, item.id), expected);
      assert.equal(counts.snapshots, 2, "no malformed identity can borrow a complete snapshot digest");
      assert.deepEqual(counts.native, [...events, ...events]);
    });
    assert.deepEqual(await fs.readFile(native(item.file)), item.bytes);
  });
});

test("snapshot derivations: missing blobs produce fresh partial snapshots/limits and restored bytes may reuse only the old pure digest", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-partial"), expected = await reference(root, item);
  const active = reader(root), observed = observe(t), counts = observed.counts;
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    await fs.rm(native(item.blobs[1].file));
    const partial = await active.read(KEY, item.id), expectedPartial = await observed.quiet(() => reference(root, item));
    assert.ok(partial); assert.deepEqual(partial, expectedPartial);
    assert.ok(partial.limits.some(limit => limit.kind === "missing_file")); assert.ok(Object.hasOwn(partial.session!, "__v4CompactStorage"));
    assert.deepEqual(await active.read(KEY, item.id), expectedPartial); assert.equal(counts.snapshots, 3);
    await fs.writeFile(native(item.blobs[1].file), item.blobs[1].bytes);
    assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(counts.snapshots, 3, "partial results never overwrote the complete identity");
  });
});

test("snapshot derivations: invalid JSON/UTF8 and wrong blob types never share a partial digest", serial, async t => {
  for (const variant of ["json", "utf8", "response-type", "input-type"] as const) await t.test(variant, async sub => {
    const root = await tempDirectory(sub), item = await store(root, `v4-snapshot-invalid-${variant}`), expected = await reference(root, item);
    const index = variant === "response-type" ? 1 : variant === "input-type" ? 2 : 0;
    const invalid = variant === "json" ? Buffer.from("{not-json") : variant === "utf8" ? Buffer.from([0xff, 0xfe])
      : Buffer.from(JSON.stringify(variant === "response-type" ? { wrong: true } : "wrong"));
    const active = reader(root), observed = observe(sub), counts = observed.counts;
    await active.withCanonicalDerivations(async () => {
      assert.deepEqual(await active.read(KEY, item.id), expected);
      await fs.writeFile(native(item.blobs[index].file), invalid);
      const actual = await active.read(KEY, item.id), expectedInvalid = await observed.quiet(() => reference(root, item));
      assert.ok(actual); assert.deepEqual(actual, expectedInvalid);
      assert.ok(actual.limits.some(limit => limit.kind === "compact")); assert.ok(Object.hasOwn(actual.session!, "__v4CompactStorage"));
      assert.deepEqual(await active.read(KEY, item.id), expectedInvalid); assert.equal(counts.snapshots, 3);
      await fs.writeFile(native(item.blobs[index].file), item.blobs[index].bytes);
      assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(counts.snapshots, 3);
    });
  });
});

test("snapshot derivations: malformed wire JSON/UTF8 is physically reread and cannot revive a stored success", serial, async t => {
  for (const variant of ["json", "utf8"] as const) await t.test(variant, async sub => {
    const root = await tempDirectory(sub), item = await store(root, `v4-snapshot-wire-${variant}`), expected = await reference(root, item);
    const active = reader(root), observed = observe(sub), counts = observed.counts;
    await active.withCanonicalDerivations(async () => {
      assert.deepEqual(await active.read(KEY, item.id), expected);
      await fs.writeFile(native(item.file), variant === "json" ? Buffer.from("{broken") : Buffer.from([0xff]));
      const actual = await active.read(KEY, item.id), expectedInvalid = await observed.quiet(() => reference(root, item));
      assert.ok(actual); assert.deepEqual(actual, expectedInvalid); assert.equal(actual.session, null);
      assert.ok(actual.limits.some(limit => limit.kind === "invalid_json"));
      assert.deepEqual(await active.read(KEY, item.id), expectedInvalid); assert.equal(counts.snapshots, 1);
      await fs.writeFile(native(item.file), item.bytes);
      assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(counts.snapshots, 1);
    });
  });
});

test("snapshot derivations: warm digest never hides revision/blob/claim EIO or changes the original error cause", serial, async t => {
  for (const kind of ["revision", "blob", "claim"] as const) await t.test(kind, async sub => {
    const root = await tempDirectory(sub), item = await store(root, `v4-snapshot-eio-${kind}`), expected = await reference(root, item);
    const target = kind === "revision" ? item.file : kind === "blob" ? item.blobs[0].file : path.join(root, "blobs", item.id, "claim-0.json");
    const io = Object.assign(new Error("owned real-read EIO boundary"), { code: "EIO" });
    let fail = false;
    const active = reader(root), observed = observe(sub, file => fail && file === native(target) ? Promise.reject(io) : undefined), counts = observed.counts;
    await active.withCanonicalDerivations(async () => {
      assert.deepEqual(await active.read(KEY, item.id), expected); fail = true;
      for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(active.read(KEY, item.id), error => error instanceof LegacyReadIoError && error.code === "EIO" && error.cause === io);
      assert.equal(counts.snapshots, 1); fail = false;
      assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(counts.snapshots, 1);
    });
  });
});

test("snapshot derivations: beforeRead disables all sharing and retains complete callback/native order and ordinal EIO", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-hooks"), events: string[] = [];
  const hooked = new LegacyTaskReader([{ key: KEY, path: root }], { beforeRead(_key, relative) { events.push(relative); } });
  const observed = observe(t), counts = observed.counts;
  const expected = await hooked.read(KEY, item.id), expectedEvents = events.splice(0), expectedNative = counts.native.splice(0);
  counts.snapshots = 0; counts.slotParses = 0;
  await hooked.withCanonicalDerivations(async () => {
    assert.deepEqual(await hooked.read(KEY, item.id), expected); assert.deepEqual(await hooked.read(KEY, item.id), expected);
  });
  assert.equal(counts.snapshots, 2); assert.equal(counts.slotParses, 6);
  assert.deepEqual(events, [...expectedEvents, ...expectedEvents]); assert.deepEqual(counts.native, [...expectedNative, ...expectedNative]);
  let blobReads = 0;
  const io = Object.assign(new Error("third original hook read"), { code: "EIO" });
  const faulty = new LegacyTaskReader([{ key: KEY, path: root }], { beforeRead(_key, relative) { if (relative.endsWith(".blob") && ++blobReads === 3) throw io; } });
  await assert.rejects(faulty.withCanonicalDerivations(() => faulty.read(KEY, item.id)), error => error instanceof LegacyReadIoError && error.cause === io && error.code === "EIO");
  assert.equal(blobReads, 3);
});

test("snapshot derivations: unscoped/nested/rejected scopes and other readers never leak their pure maps", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-lifetime"), expected = await reference(root, item);
  const active = reader(root), another = reader(root), observed = observe(t), counts = observed.counts;
  assert.deepEqual(await active.read(KEY, item.id), expected); assert.deepEqual(await active.read(KEY, item.id), expected);
  assert.equal(counts.snapshots, 2); counts.snapshots = 0;
  await active.withCanonicalDerivations(async () => {
    assert.deepEqual(await active.read(KEY, item.id), expected);
    await active.withCanonicalDerivations(async () => { assert.deepEqual(await active.read(KEY, item.id), expected); assert.deepEqual(await active.read(KEY, item.id), expected); });
    assert.equal(counts.snapshots, 2);
    assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(counts.snapshots, 2);
    assert.deepEqual(await another.read(KEY, item.id), expected); assert.deepEqual(await another.read(KEY, item.id), expected); assert.equal(counts.snapshots, 4);
  });
  assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(counts.snapshots, 5);
  const rejection = new Error("owned scope rejected");
  await assert.rejects(active.withCanonicalDerivations(async () => { await active.read(KEY, item.id); throw rejection; }), error => error === rejection);
  assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(counts.snapshots, 7);
});

test("snapshot derivations: concurrent scopes on the same reader keep distinct maps and fresh DTOs", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-concurrent"), expected = await reference(root, item);
  const active = reader(root), observed = observe(t), counts = observed.counts, ready = deferred();
  let started = 0;
  const values = await Promise.all([0, 1].map(() => active.withCanonicalDerivations(async () => {
    if (++started === 2) ready.resolve(); await ready.promise;
    const first = await active.read(KEY, item.id), second = await active.read(KEY, item.id);
    assert.deepEqual(first, expected); assert.deepEqual(second, expected); return [first, second];
  })));
  assert.equal(counts.snapshots, 2); assert.equal(counts.wireParses, 4); assert.equal(counts.slotParses, 12);
  assert.notStrictEqual(values[0][0]!.session, values[1][0]!.session);
});

test("snapshot derivations: an in-flight read and a late-start inherited context cannot hit or repopulate a closed scope", serial, async t => {
  const root = await tempDirectory(t), item = await store(root, "v4-snapshot-late"), expected = await reference(root, item);
  const active = reader(root), waiting = deferred(), release = deferred();
  let delay = false, late!: Promise<LegacyTaskRead | null>;
  const observed = observe(t, (file, actualRead) => delay && file === native(item.blobs[0].file) ? (async () => { waiting.resolve(); await release.promise; return actualRead(); })() : undefined);
  t.after(() => { delay = false; release.resolve(); });
  await active.withCanonicalDerivations(async () => { assert.deepEqual(await active.read(KEY, item.id), expected); delay = true; late = active.read(KEY, item.id); });
  await waiting.promise; delay = false; release.resolve();
  assert.deepEqual(await late, expected); assert.equal(observed.counts.snapshots, 2);
  assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(observed.counts.snapshots, 3);
  const start = deferred(); t.after(() => start.resolve());
  await active.withCanonicalDerivations(async () => {
    late = (async () => { await start.promise; return active.read(KEY, item.id); })();
    assert.deepEqual(await active.read(KEY, item.id), expected);
  });
  start.resolve(); assert.deepEqual(await late, expected); assert.equal(observed.counts.snapshots, 5);
  assert.deepEqual(await active.read(KEY, item.id), expected); assert.equal(observed.counts.snapshots, 6);
});

test("snapshot derivations: actual private helpers share fixed digest keys/values and the original 4096 FIFO without caching slots/DTOs", serial, async () => {
  // Supplemental pure-map boundary proof, not a replacement for the real-file cases above.
  const file = fileURLToPath(new URL("../../src/lightweight/legacy/taskReader.ts", import.meta.url)), source = await fs.readFile(file, "utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
  const declaration = ast.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
    .find(item => ts.isIdentifier(item.name) && item.name.text === "CANONICAL_DERIVATION_BOUND");
  assert.ok(declaration?.initializer && ts.isNumericLiteral(declaration.initializer));
  assert.equal(Number(declaration.initializer.getText(ast).replaceAll("_", "")), 4096);
  const functions = ["snapshotDigest", "canonicalDigest", "closeDerivations"].map(name => {
    const statement = ast.statements.find(item => ts.isFunctionDeclaration(item) && item.name?.text === name);
    assert.ok(statement && ts.isFunctionDeclaration(statement) && statement.body); return statement.getText(ast);
  });
  const memoInterface = ast.statements.find(item => ts.isInterfaceDeclaration(item) && item.name.text === "CanonicalDerivations");
  assert.ok(memoInterface && ts.isInterfaceDeclaration(memoInterface));
  assert.deepEqual(memoInterface.members.map(member => member.name?.getText(ast)).sort(), ["active", "digests"]);
  let snapshotCalculations = 0;
  const compiled = ts.transpileModule(`const ${declaration.getText(ast)};\n${functions.join("\n")}\n({ snapshotDigest, canonicalDigest, closeDerivations });`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  interface Memo { active: boolean; digests: Map<string, string> }
  const actual = runInNewContext(compiled, { legacySha256, legacyCanonical, JSON: { stringify(value: unknown) {
    if (object(value) && value.snapshotProbe === PROBE) snapshotCalculations++;
    return JSON.stringify(value);
  } } }, { timeout: 1000 }) as {
    snapshotDigest(value: LegacyObject, wire: string | undefined, inputs: { complete: boolean; slots: string[] }, memo: Memo): string;
    canonicalDigest(value: unknown, wire: string | undefined, memo: Memo): string;
    closeDerivations(memo: Memo): void;
  };
  const memo: Memo = { active: true, digests: new Map() }, value = { snapshotProbe: PROBE, tiny: true };
  const slots = Array.from({ length: 10_000 }, (_, index) => `${index}:${legacySha256(String(index))}`), inputs = { complete: true, slots };
  const wire = legacySha256("observed wire bytes"), suffix = legacySha256(JSON.stringify([wire, slots])), key = `hydrated-snapshot:${suffix}`;
  assert.equal(actual.canonicalDigest(value, suffix, memo), legacySha256(legacyCanonical(value)));
  assert.equal(actual.snapshotDigest(value, wire, inputs, memo), legacySha256(JSON.stringify(value)));
  assert.ok(memo.digests.has(suffix)); assert.ok(memo.digests.has(key), "canonical and snapshot namespaces cannot collide");
  assert.equal(key.length, "hydrated-snapshot:".length + 64, "even a long slot vector leaves only a fixed digest key in scope");
  const keys = [key];
  for (let index = 1; index <= 4095; index++) {
    const observedWire = legacySha256(String(index)), complete = { complete: true, slots: [] };
    keys.push(`hydrated-snapshot:${legacySha256(JSON.stringify([observedWire, []]))}`);
    actual.snapshotDigest(value, observedWire, complete, memo); assert.ok(memo.digests.size <= 4096);
  }
  assert.equal(memo.digests.size, 4096); assert.equal(memo.digests.has(suffix), false);
  assert.ok([...memo.digests.keys()].every(entry => /^hydrated-snapshot:[a-f0-9]{64}$/.test(entry)));
  assert.ok([...memo.digests.values()].every(entry => /^[a-f0-9]{64}$/.test(entry)), "no slots, bytes, DTO, limits or read success survive in the map");
  const beforeHit = snapshotCalculations;
  actual.snapshotDigest(value, wire, inputs, memo); assert.equal(snapshotCalculations, beforeHit);
  actual.snapshotDigest(value, legacySha256("4096"), { complete: true, slots: [] }, memo);
  assert.equal(memo.digests.has(keys[0]), false, "hit did not promote the oldest FIFO entry");
  actual.snapshotDigest(value, wire, inputs, memo); assert.equal(snapshotCalculations, beforeHit + 2); assert.equal(memo.digests.has(keys[1]), false);
  actual.snapshotDigest(value, wire, { complete: false, slots }, memo);
  actual.snapshotDigest(value, undefined, inputs, memo); assert.equal(snapshotCalculations, beforeHit + 4, "partial and hook identities cannot borrow a warm complete digest");
  actual.closeDerivations(memo); assert.equal(memo.active, false); assert.equal(memo.digests.size, 0);
  actual.snapshotDigest(value, wire, inputs, memo); actual.snapshotDigest(value, wire, inputs, memo);
  assert.equal(snapshotCalculations, beforeHit + 6); assert.equal(memo.digests.size, 0, "a closed map is never repopulated");
});
