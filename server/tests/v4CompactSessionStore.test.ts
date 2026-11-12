import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4SessionStore, V4StoreConflictError } from "../src/v4/sessionStore.js";
import { CompactSessionStore } from "../src/v4/compactSessionStore.js";
import { V4BlobStore, V4BlobIntegrityError } from "../src/v4/blobStore.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4MockProvider } from "../src/v4/mockProvider.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import type { V4Session, V4Store } from "../src/v4/types.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-compact-"));
  const original = new V4SessionStore(path.join(root, "original"));
  const controller = new V4Controller({ store: original, provider: new V4MockProvider() });
  const session = await controller.create({ seed: { scenario: "success", literal: { __v4BlobSlot: 0 }, fakeRef: { schemaVersion: "v4-blob-ref-v1", sha256: "a".repeat(64), byteLength: 2 } } });
  const raw = new V4SessionStore(path.join(root, "compact")); const blobs = new V4BlobStore({ rootPath: path.join(root, "blobs") });
  const compact = new CompactSessionStore({ store: raw, blobs });
  t.after(async () => { controller.dispose(); assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert(path.basename(root).startsWith("ap-v4-compact-")); await fs.rm(root, { recursive: true, force: true }); });
  return { root, raw, blobs, compact, session, original };
}
test("compact: real journal contains references, restarts hydrate identical original objects, user fake refs stay literal", async t => {
  const f = await fixture(t); f.session.artifacts[0].content.large = "UNIQUE-LARGE-CONTENT ".repeat(12000);
  await f.compact.create(f.session);
  const journal = await fs.readFile(path.join(f.raw.rootPath, f.session.id, "revision-0.json"), "utf8");
  assert(!journal.includes("UNIQUE-LARGE-CONTENT")); assert(journal.length < 16000);
  const after = await new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: new V4BlobStore({ rootPath: f.blobs.rootPath }) }).read(f.session.id);
  assert.deepEqual(after, f.session); assert(!Object.hasOwn(after!, "__v4CompactStorage"));
  assert.deepEqual(after!.artifacts[0].content.literal, { __v4BlobSlot: 0 });
  for (let i = 1; i <= 3; i++) { const next = structuredClone(after!); next.revision = i; next.lastObservedAt += i; await f.compact.commit(next.id, i - 1, next); }
  const blobFiles = await fs.readdir(path.join(f.blobs.rootPath, f.session.id));
  assert.equal(blobFiles.filter(name => name.endsWith(".blob")).length, 1, "unchanged original content is stored once across four revisions");
});
test("compact: full prepared input and raw response are externalized and byte-identical on reload", async t => {
  const f = await fixture(t); const source = f.session;
  source.attempts.push({ id: "a", commandKey: "c", stageId: source.stageId, kind: "author", modelId: "offline", ownerId: "owner", ownerPid: process.pid,
    status: "response_recorded", inputFingerprint: "f".repeat(64), subject: { kind: "source_scope", artifactId: "seed" }, startedAt: source.createdAt,
    deadlineAt: source.deadlineAt, response: "ORIGINAL-RESPONSE ".repeat(9000), responseSha256: null, error: null,
    preparedInput: { prompt: "ORIGINAL-PROMPT ".repeat(9000), sourceReceipts: [{ nested: "RECEIPT ".repeat(9000) }], responseTemplate: { field: "TEMPLATE ".repeat(9000) } } as unknown as V4PreparedInput });
  await f.compact.create(source);
  const wire = await fs.readFile(path.join(f.raw.rootPath, source.id, "revision-0.json"), "utf8");
  assert(!/ORIGINAL-PROMPT|ORIGINAL-RESPONSE|RECEIPT |TEMPLATE /.test(wire));
  assert.deepEqual(await f.compact.read(source.id), source);
});
test("compact: existing inline sessions stay readable; controller uses unchanged interface through continue and restart", async t => {
  const f = await fixture(t);
  assert.deepEqual(await new CompactSessionStore({ store: f.original, blobs: f.blobs }).read(f.session.id), f.session);
  const provider = new V4MockProvider(); const controller = new V4Controller({ store: f.compact, provider });
  t.after(() => controller.dispose());
  await f.compact.create(f.session);
  const done = await controller.command(f.session.id, { requestId: "one-step", action: "continue" });
  assert.equal(provider.calls.length, 1);
  assert.deepEqual(await new CompactSessionStore({ store: new V4SessionStore(f.raw.rootPath), blobs: f.blobs }).read(f.session.id), done);
});
test("compact: failed CAS never overwrites accepted state; independently saved blobs do not renew scientific budget", async t => {
  const f = await fixture(t); await f.compact.create(f.session);
  const next = structuredClone(f.session); next.revision = 1; next.artifacts[0].content.added = "one";
  await f.compact.commit(next.id, 0, next);
  const stale = structuredClone(f.session); stale.revision = 1; stale.artifacts[0].content.added = "stale";
  await assert.rejects(f.compact.commit(stale.id, 0, stale), V4StoreConflictError);
  assert.deepEqual(await f.compact.read(next.id), next);
  assert.equal((await f.compact.read(next.id))!.totalRequests, f.session.totalRequests);
});
test("compact: missing/corrupt blob and descriptor tampering never fall back to encoded marker content", async t => {
  const f = await fixture(t); await f.compact.create(f.session);
  const wire = await f.raw.read(f.session.id) as V4Session & { __v4CompactStorage: { schemaVersion: string; slots: Array<{ blob: { sha256: string } }> } };
  const ref = wire.__v4CompactStorage.slots[0].blob;
  await fs.writeFile(path.join(f.blobs.rootPath, f.session.id, `${ref.sha256}.blob`), "{}");
  await assert.rejects(f.compact.read(f.session.id), V4BlobIntegrityError);
  const broken = structuredClone(wire); broken.__v4CompactStorage.schemaVersion = "future-v2";
  const injected: V4Store = { rootPath: f.raw.rootPath, create: async () => undefined, commit: async () => undefined, read: async () => broken };
  await assert.rejects(new CompactSessionStore({ store: injected, blobs: f.blobs }).read(f.session.id), V4BlobIntegrityError);
});
test("compact: unsupported JSON values and reserved top-level descriptors are rejected instead of normalized", async t => {
  const f = await fixture(t);
  for (const value of [undefined, Number.NaN, new Date(), () => "not JSON"]) {
    const session = structuredClone(f.session); session.artifacts[0].content.bad = value;
    await assert.rejects(f.compact.create(session), V4BlobIntegrityError);
  }
  await assert.rejects(f.compact.create({ ...f.session, __v4CompactStorage: { schemaVersion: "fake" } } as V4Session), V4BlobIntegrityError);
});
test("compact: 25 slots use one batch per save/read and still detect disk corruption after prior hydration", async t => {
  const f = await fixture(t); const counts = { save: 0, read: 0 };
  class BatchOnlyStore extends V4BlobStore {
    override async put(): Promise<never> { throw new Error("Per-slot put repeats the manifest scan."); }
    override async read(): Promise<never> { throw new Error("Per-slot read repeats the manifest scan."); }
    override async putMany(...args: Parameters<V4BlobStore["putMany"]>) { counts.save++; return super.putMany(...args); }
    override async readMany(...args: Parameters<V4BlobStore["readMany"]>) { counts.read++; return super.readMany(...args); }
  }
  const compact = new CompactSessionStore({ store: f.raw, blobs: new BatchOnlyStore({ rootPath: f.blobs.rootPath }) });
  const artifact = f.session.artifacts[0];
  f.session.artifacts = Array.from({ length: 25 }, (_, index) => ({ ...artifact, id: `artifact-${index}`, content: { index, text: "source ϕ 中文".repeat(100) } }));
  await compact.create(f.session); assert.deepEqual(await compact.read(f.session.id), f.session);
  assert.deepEqual(counts, { save: 1, read: 1 });
  const next = structuredClone(f.session); next.revision = 1;
  await compact.commit(next.id, 0, next); assert.deepEqual(await compact.read(next.id), next);
  assert.deepEqual(counts, { save: 2, read: 2 });
  const wire = await f.raw.read(next.id) as V4Session & { __v4CompactStorage: { slots: Array<{ blob: { sha256: string } }> } };
  const ref = wire.__v4CompactStorage.slots[24].blob;
  await fs.writeFile(path.join(f.blobs.rootPath, next.id, `${ref.sha256}.blob`), "bad fixture");
  await assert.rejects(compact.read(next.id), V4BlobIntegrityError);
  const failure = structuredClone(next); failure.revision = 2;
  await assert.rejects(compact.commit(next.id, 1, failure), V4BlobIntegrityError);
  assert.equal((await f.raw.read(next.id))!.revision, 1, "failed integrity check cannot publish the scientific revision");
});
