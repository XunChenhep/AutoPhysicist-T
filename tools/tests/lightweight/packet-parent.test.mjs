// Synthetic packet bytes only. No author, model, HTTP, service or research data.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { packetContents, reconstruct, writePacket } from "../../lightweight/blind/packet.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const instructionText = Buffer.from("Neutral fixed packet instruction.\n");
const instruction = { version: "synthetic", sha256: hash(instructionText), text: instructionText };
const requestBytes = Buffer.from("Neutral text\r\n中文🙂\n" + "x".repeat(2200));
const options = packetDir => ({ packetDir, requestBytes, instruction });
async function temporary(t) {
  const created = await fs.mkdtemp(path.join(os.tmpdir(), "ap-packet-parent-neutral-"));
  const root = await fs.realpath(created), identity = await fs.lstat(root, { bigint: true });
  t.after(async () => {
    const stat = await fs.lstat(root, { bigint: true });
    assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
    assert.equal(stat.dev, identity.dev); assert.equal(stat.ino, identity.ino);
    assert.equal(await fs.realpath(root), root);
    assert.ok(path.basename(root).startsWith("ap-packet-parent-neutral-"));
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}
async function assertContents(packetDir, manifest) {
  const expected = packetContents(options(packetDir));
  assert.deepEqual(await fs.readFile(path.join(packetDir, "request.txt")), requestBytes);
  assert.equal(manifest.request.bytes, requestBytes.length); assert.equal(manifest.request.sha256, hash(requestBytes));
  for (const [name, bytes] of expected.files) {
    assert.deepEqual(await fs.readFile(path.join(packetDir, name)), bytes);
    assert.deepEqual(manifest.files[name], { sha256: hash(bytes), bytes: bytes.length });
  }
  const view = await fs.readFile(path.join(packetDir, "request.wrapped.txt"), "utf8");
  assert.equal(reconstruct(view, manifest.wrapped.insertedAfterViewLines), requestBytes.toString("utf8"));
}

test("Windows existing drive-root parent supports an exclusive owned packet child", { skip: process.platform !== "win32" }, async t => {
  const driveRoot = path.parse(path.resolve(process.cwd())).root;
  const packetDir = path.join(driveRoot, "ap-packet-parent-neutral-" + randomUUID());
  let packetIdentity;
  const before = await fs.lstat(driveRoot, { bigint: true });
  assert.ok(before.isDirectory() && !before.isSymbolicLink());
  t.after(async () => {
    const after = await fs.lstat(driveRoot, { bigint: true });
    assert.equal(after.dev, before.dev); assert.equal(after.ino, before.ino);
    const stat = await fs.lstat(packetDir).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    if (stat === null) return;
    assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
    assert.ok(packetIdentity, "retain any incompletely-created fixture without an ownership identity");
    const child = await fs.lstat(packetDir, { bigint: true });
    assert.equal(child.dev, packetIdentity.dev); assert.equal(child.ino, packetIdentity.ino);
    assert.equal(path.dirname(packetDir), driveRoot); assert.ok(path.basename(packetDir).startsWith("ap-packet-parent-neutral-"));
    assert.equal((await fs.realpath(packetDir)).toLowerCase(), packetDir.toLowerCase());
    await fs.rm(packetDir, { recursive: true, force: true }); // exact owned child, never the drive root
  });
  const manifest = await writePacket(options(packetDir));
  packetIdentity = await fs.lstat(packetDir, { bigint: true });
  await assertContents(packetDir, manifest);
});

test("plain existing parent and missing nested parent preserve every packet byte and manifest", async t => {
  const root = await temporary(t);
  for (const relative of ["packet", "new-parent/nested/packet"]) {
    const packetDir = path.join(root, relative);
    await assertContents(packetDir, await writePacket(options(packetDir)));
  }
});

test("existing packet directory is never reused or overwritten", async t => {
  const root = await temporary(t), packetDir = path.join(root, "packet");
  await fs.mkdir(packetDir); await fs.writeFile(path.join(packetDir, "sentinel"), "keep", { flag: "wx" });
  await assert.rejects(writePacket(options(packetDir)), { code: "EEXIST" });
  assert.equal(await fs.readFile(path.join(packetDir, "sentinel"), "utf8"), "keep");
  assert.deepEqual(await fs.readdir(packetDir), ["sentinel"]);
});

test("non-directory parent is rejected without creating packet files", async t => {
  const root = await temporary(t), parent = path.join(root, "not-a-directory"); await fs.writeFile(parent, "keep", { flag: "wx" });
  await assert.rejects(writePacket(options(path.join(parent, "packet"))), error => error.code === "PACKET_PARENT_NOT_PLAIN" || error.code === "ENOTDIR");
  assert.equal(await fs.readFile(parent, "utf8"), "keep");
});

test("redirected ancestor is rejected before creating a missing parent below it", async t => {
  const root = await temporary(t), actual = path.join(root, "actual"), link = path.join(root, "redirect");
  await fs.mkdir(actual); await fs.symlink(actual, link, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(writePacket(options(path.join(link, "new-parent", "packet"))), { code: "PACKET_PARENT_NOT_PLAIN" });
  assert.deepEqual(await fs.readdir(actual), []);
});

test("invalid UTF-8 request still fails before any parent creation", async t => {
  const root = await temporary(t), parent = path.join(root, "not-created");
  await assert.rejects(writePacket({ ...options(path.join(parent, "packet")), requestBytes: Buffer.from([255]) }), { code: "REQUEST_NOT_UTF8" });
  await assert.rejects(fs.lstat(parent), { code: "ENOENT" });
});

test("owned missing-parent permission errors are propagated without retry or packet creation", async t => {
  const root = await temporary(t), parent = path.join(root, "permission-denied"), packetDir = path.join(parent, "packet");
  const original = fs.mkdir, denied = Object.assign(new Error("SYNTHETIC owned-parent permission error"), { code: "EACCES" });
  let attempts = 0;
  // Exact owned-path test seam, not a production injection or a user's ACL claim.
  fs.mkdir = async (directory, ...args) => { if (directory === parent) { attempts++; throw denied; } return original(directory, ...args); };
  try { await assert.rejects(writePacket(options(packetDir)), error => error === denied); }
  finally { fs.mkdir = original; }
  assert.equal(attempts, 1); await assert.rejects(fs.lstat(parent), { code: "ENOENT" });
});
