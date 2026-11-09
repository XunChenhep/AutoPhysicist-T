import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4BlobStore, V4BlobIntegrityError, V4BlobLimitError } from "../src/v4/blobStore.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-blobs-"));
  t.after(async () => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert(path.basename(root).startsWith("ap-v4-blobs-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
test("blob: immutable exact-byte identity survives independent store restart; repeat put has one quota claim", async t => {
  const root = await fixture(t); const store = new V4BlobStore({ rootPath: root });
  const bytes = Buffer.from("\uFEFF原文\r\n$G_5$\n\u0000 raw bytes");
  const ref = await store.put("v4-a", bytes);
  assert.equal(ref.sha256, sha(bytes)); assert.equal(ref.byteLength, bytes.length);
  assert.deepEqual(await new V4BlobStore({ rootPath: root }).read("v4-a", ref), bytes);
  assert.deepEqual(await store.put("v4-a", bytes), ref);
  assert.equal((await fs.readdir(path.join(root, "v4-a"))).filter(name => name.startsWith("claim-")).length, 1);
  await assert.rejects(store.read("v4-other", ref), V4BlobIntegrityError);
  await assert.rejects(store.read("v4-a", { ...ref, byteLength: ref.byteLength + 1 }), V4BlobIntegrityError);
});
test("blob: copied input cannot be mutated during asynchronous publication", async t => {
  const root = await fixture(t); const store = new V4BlobStore({ rootPath: root });
  const input = Buffer.from("original"); const pending = store.put("v4-a", input); input.fill(0);
  const ref = await pending; assert.equal((await store.read("v4-a", ref)).toString(), "original");
});
test("blob: two independent writers cannot overspend the last quota slot", async t => {
  const root = await fixture(t);
  const options = { rootPath: root, limits: { maxBlobBytes: 16, maxSessionBytes: 5, maxSessionBlobs: 1 } };
  const results = await Promise.allSettled([new V4BlobStore(options).put("v4-a", Buffer.from("first")), new V4BlobStore(options).put("v4-a", Buffer.from("other"))]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);
  const files = await fs.readdir(path.join(root, "v4-a"));
  assert.equal(files.filter(name => name.startsWith("claim-")).length, 1);
  assert.equal(files.filter(name => name.endsWith(".blob")).length, 1);
});
test("blob: same-byte concurrent writers deduplicate without overwriting successful bytes", async t => {
  const root = await fixture(t); const opts = { rootPath: root, limits: { maxSessionBlobs: 1 } };
  const refs = await Promise.all([new V4BlobStore(opts).put("v4-a", Buffer.from("same")), new V4BlobStore(opts).put("v4-a", Buffer.from("same"))]);
  assert.deepEqual(refs[0], refs[1]);
  assert.equal((await fs.readdir(path.join(root, "v4-a"))).filter(name => name.startsWith("claim-")).length, 1);
});
test("blob: corrupt/missing bytes and broken quota chain fail closed without deletion or overwrite", async t => {
  const root = await fixture(t); const store = new V4BlobStore({ rootPath: root });
  const ref = await store.put("v4-a", Buffer.from("first"));
  const filename = path.join(root, "v4-a", `${ref.sha256}.blob`);
  await fs.writeFile(filename, "wrong"); // Deliberate corruption of this isolated fixture only.
  await assert.rejects(store.read("v4-a", ref), V4BlobIntegrityError);
  await assert.rejects(store.put("v4-a", Buffer.from("first")), V4BlobIntegrityError);
  assert.equal(await fs.readFile(filename, "utf8"), "wrong");
  await fs.unlink(filename);
  await assert.rejects(store.read("v4-a", ref), V4BlobIntegrityError);
  await store.put("v4-b", Buffer.from("one")); await store.put("v4-b", Buffer.from("two"));
  await fs.unlink(path.join(root, "v4-b", "claim-0.json"));
  await assert.rejects(store.put("v4-b", Buffer.from("three")), V4BlobIntegrityError);
});
test("blob: invalid scope/ref, oversized payload and linked scope are rejected", async t => {
  const root = await fixture(t); const store = new V4BlobStore({ rootPath: root, limits: { maxBlobBytes: 4 } });
  await assert.rejects(store.put("v4-a", Buffer.from("12345")), V4BlobLimitError);
  await assert.rejects(store.put("../escape", Buffer.from("x")));
  await assert.rejects(store.put("legacy", Buffer.from("x")));
  const target = path.join(root, "owned-target"); await fs.mkdir(target);
  await fs.symlink(target, path.join(root, "v4-link"), "junction");
  await assert.rejects(store.put("v4-link", Buffer.from("x")), V4BlobIntegrityError);
  assert.deepEqual(await fs.readdir(target), []);
});
test("blob batch: one current quota scan per operation, every current blob still read; no repeat temp rewrites", async t => {
  const root = await fixture(t); const store = new V4BlobStore({ rootPath: root });
  const inputs = Array.from({ length: 25 }, (_, index) => Buffer.from(`content-${index}`));
  const refs = await store.putMany("v4-a", inputs);
  const counts = { claims: 0, blobs: 0, writes: 0 };
  const original = fs.open;
  fs.open = (async (...args: Parameters<typeof fs.open>) => {
    const name = path.basename(String(args[0]));
    if (name.startsWith("claim-")) counts.claims++;
    if (name.endsWith(".blob")) counts.blobs++;
    if (name.startsWith(".pending-")) counts.writes++;
    return original(...args);
  }) as typeof fs.open;
  try {
    assert.deepEqual(await store.putMany("v4-a", inputs), refs);
    assert.deepEqual(counts, { claims: 25, blobs: 25, writes: 0 });
    assert.deepEqual(await store.readMany("v4-a", refs), inputs);
    assert.deepEqual(counts, { claims: 50, blobs: 50, writes: 0 });
    assert.deepEqual(await store.readMany("v4-a", [refs[0], refs[0]]), [inputs[0], inputs[0]]);
    assert.deepEqual(counts, { claims: 75, blobs: 51, writes: 0 }, "duplicate reference shares verification only within this call");
  } finally { fs.open = original; }
});
test("blob batch: same instance re-verifies changed old bytes, quota records and directory links after a successful read", async t => {
  const root = await fixture(t); const store = new V4BlobStore({ rootPath: root });
  const inputs = [Buffer.from("one"), Buffer.from("two")]; const refs = await store.putMany("v4-a", inputs);
  assert.deepEqual(await store.readMany("v4-a", refs), inputs);
  const blobPath = path.join(root, "v4-a", `${refs[1].sha256}.blob`);
  await fs.writeFile(blobPath, "bad");
  await assert.rejects(store.readMany("v4-a", refs), V4BlobIntegrityError);
  await assert.rejects(store.putMany("v4-a", inputs), V4BlobIntegrityError);
  assert.equal(await fs.readFile(blobPath, "utf8"), "bad");
  await fs.writeFile(blobPath, inputs[1]);
  const claimPath = path.join(root, "v4-a", "claim-0.json"); const claim = await fs.readFile(claimPath);
  await fs.writeFile(claimPath, claim.toString().replace('"index":0', '"index":9'));
  await assert.rejects(store.readMany("v4-a", refs), V4BlobIntegrityError);
  await assert.rejects(store.putMany("v4-a", inputs), V4BlobIntegrityError);
  await fs.writeFile(claimPath, claim);
  assert.deepEqual(await store.readMany("v4-a", refs), inputs);
  await fs.rename(path.join(root, "v4-a"), path.join(root, "saved-a"));
  await fs.symlink(path.join(root, "saved-a"), path.join(root, "v4-a"), "junction");
  await assert.rejects(store.readMany("v4-a", refs), V4BlobIntegrityError);
  await assert.rejects(store.putMany("v4-a", inputs), V4BlobIntegrityError);
});
test("blob batch: independent concurrent batches retain exact quota and bounded conflict semantics", async t => {
  const root = await fixture(t); const options = { rootPath: root, limits: { maxSessionBlobs: 2, maxSessionBytes: 6 } };
  const input = [Buffer.from("one"), Buffer.from("two")];
  const [left, right] = await Promise.all([new V4BlobStore(options).putMany("v4-a", input), new V4BlobStore(options).putMany("v4-a", input)]);
  assert.deepEqual(left, right);
  assert.deepEqual(await new V4BlobStore(options).readMany("v4-a", left), input);
  assert.equal((await fs.readdir(path.join(root, "v4-a"))).filter(name => name.startsWith("claim-")).length, 2);
  await assert.rejects(new V4BlobStore(options).putMany("v4-a", [Buffer.from("new")]), V4BlobLimitError);
  await assert.rejects(new V4BlobStore(options).readMany("v4-other", left), V4BlobIntegrityError);
  await assert.rejects(new V4BlobStore(options).readMany("v4-a", [left[0], { ...left[0], byteLength: 4 }]), V4BlobIntegrityError);
});
test("blob batch: caller input/ref mutation and duplicate-result mutation do not change verified bytes", async t => {
  const root = await fixture(t); const store = new V4BlobStore({ rootPath: root });
  const input = [Buffer.from("one"), Buffer.from("two")]; const writing = store.putMany("v4-a", input);
  input[0].fill(0); input[1].fill(0);
  const refs = await writing; const expected = refs[0].sha256;
  const reading = store.readMany("v4-a", [refs[0], refs[0]]); refs[0].sha256 = "0".repeat(64);
  const bytes = await reading; bytes[0].fill(0); assert.equal(bytes[1].toString(), "one");
  assert.equal(sha(bytes[1]), expected);
});
