import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LegacyReadIoError, LegacyTaskReader, LegacyUnsafePathError, legacyCanonical, legacySha256 } from "../../src/lightweight/legacy/taskReader.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
// Source-only adapter copies may read the unchanged registered engineering
// corpus from an explicitly supplied repository. All writable fixtures stay
// under REPO; the original session counts and hash assertions stay mandatory.
const LEGACY_REPO = process.env.AP_LW_LEGACY_FIXTURE_REPOSITORY ?? REPO;
assert.ok(path.isAbsolute(LEGACY_REPO), "Legacy engineering fixture repository must be absolute.");
const WORK = path.join(REPO, ".codex-tmp", "m14-reader-20261004");
const ID = "v4-storage-fixture";
const native = (value: string) => process.platform === "win32" ? path.toNamespacedPath(value) : value;
async function fixture(label: string): Promise<string> {
  await fs.mkdir(WORK, { recursive: true });
  return fs.mkdtemp(path.join(WORK, `${label}-`));
}
async function write(root: string, relative: string, value: unknown): Promise<void> {
  const target = path.join(root, ...relative.split("/"));
  await fs.mkdir(native(path.dirname(target)), { recursive: true });
  await fs.writeFile(native(target), typeof value === "string" ? value : `${JSON.stringify(value)}\n`);
}
const artifact = (content: unknown, sha256 = legacySha256(legacyCanonical(content))) => ({ id: "reference_intake:body", stageId: "reference_intake", kind: "body", author: "historical-author", content, sha256 });
const session = (id = ID, revision = 0) => ({ id, revision, status: "in_progress", stages: { reference_intake: { status: "unaccepted", reason: "Stored author's historical judgement." } }, artifacts: [artifact({ z: 2, a: [1, { b: 3, a: 4 }] })], attempts: [] as unknown[], totalRequests: 0, terminal: null, error: "Original failure; no recovery was attempted." });
async function revision(root: string, value: ReturnType<typeof session> | Record<string, unknown>, previous: string | null = null): Promise<string> {
  const digest = legacySha256(JSON.stringify(value));
  await write(root, `sessions/${value.id}/revision-${value.revision}.json`, { schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: value.id, revision: value.revision, previousSha256: previous, payloadSha256: digest, session: value });
  return digest;
}

test("M14a inline historical storage retains unaccepted science, errors and exact wire bytes; pending files are ignored", async () => {
  const root = await fixture("inline");
  await revision(root, session());
  await write(root, `sessions/${ID}/.pending-incomplete`, "not a revision");
  const target = `sessions/${ID}/revision-0.json`, before = await fs.readFile(path.join(root, target));
  const reader = new LegacyTaskReader([{ key: "copy", path: root }]);
  assert.deepEqual(await reader.list(), [{ rootKey: "copy", sessionId: ID, revisions: [0] }]);
  const read = await reader.read("copy", ID);
  assert.ok(read);
  assert.equal(read.storageReadOnly, true);
  assert.deepEqual(read.session, session());
  assert.deepEqual(read.wireBytes, before);
  assert.deepEqual(read.originalErrors, [session().error]);
  assert.equal(read.artifacts[0].matches, true);
  assert.deepEqual(read.limits, []);
  assert.deepEqual(await fs.readFile(path.join(root, target)), before);
  assert.equal(await reader.read("copy", "v4-absent"), null);
});

test("M14a compact hydration checks blobs and claims while hash disagreements remain visible and retain bytes", async () => {
  const root = await fixture("compact");
  const content = { body: "Verbatim stored content." }, blobBytes = Buffer.from(JSON.stringify(content));
  const digest = legacySha256(blobBytes), ref = { schemaVersion: "v4-blob-ref-v1", sha256: digest, byteLength: blobBytes.length };
  const value = { ...session(), artifacts: [artifact({ __v4BlobSlot: 0 }, legacySha256(legacyCanonical(content)))], __v4CompactStorage: { schemaVersion: "v4-compact-session-wire-v1", slots: [{ kind: "artifact_content", index: 0, blob: ref }] } };
  await revision(root, value);
  await write(root, `blobs/${ID}/${digest}.blob`, blobBytes.toString("utf8"));
  await write(root, `blobs/${ID}/claim-0.json`, { schemaVersion: "v4-blob-quota-v1", sessionId: ID, index: 0, previousSha256: null, blob: ref });
  const reader = new LegacyTaskReader([{ key: "copy", path: root }]);
  const clean = await reader.read("copy", ID);
  assert.ok(clean);
  assert.deepEqual(clean.session?.artifacts, [artifact(content)]);
  assert.deepEqual(clean.limits, []);
  const changed = { body: "Different old bytes, deliberately inconsistent." };
  await write(root, `blobs/${ID}/${digest}.blob`, JSON.stringify(changed));
  const mismatched = await reader.read("copy", ID);
  assert.ok(mismatched);
  assert.deepEqual((mismatched.session?.artifacts as { content: unknown }[])[0].content, changed);
  assert.ok(mismatched.limits.some(item => item.kind === "blob"));
  assert.ok(mismatched.limits.some(item => item.kind === "artifact_sha"));
  assert.equal(mismatched.artifacts[0].matches, false);
  const absent = new LegacyTaskReader([{ key: "copy", path: root }], { beforeRead: (_key, relative) => { if (relative.endsWith(".blob")) throw Object.assign(new Error("injected missing blob"), { code: "ENOENT" }); } });
  const missingBlob = await absent.read("copy", ID);
  assert.ok(missingBlob?.limits.some(item => item.kind === "missing_file"));
  assert.deepEqual((missingBlob?.session?.artifacts as { content: unknown }[])[0].content, { __v4BlobSlot: 0 });
});

test("M14 reader same-call byte sharing reads each blob once, preserves every limit, and never survives the next read or hides an injected read failure", async t => {
  const root = await fixture("read-local-cache"), content = { body: "stored bytes before change" }, bytes = Buffer.from(JSON.stringify(content));
  const digest = legacySha256(bytes), ref = { schemaVersion: "v4-blob-ref-v1", sha256: digest, byteLength: bytes.length };
  await revision(root, { ...session(), artifacts: [artifact({ __v4BlobSlot: 0 }, legacySha256(legacyCanonical(content)))],
    __v4CompactStorage: { schemaVersion: "v4-compact-session-wire-v1", slots: [{ kind: "artifact_content", index: 0, blob: ref }] } });
  await write(root, `blobs/${ID}/${digest}.blob`, bytes.toString());
  await write(root, `blobs/${ID}/claim-0.json`, { schemaVersion: "v4-blob-quota-v1", sessionId: ID, index: 0, previousSha256: null, blob: ref });
  let blobReads = 0;
  const original = fs.readFile;
  t.mock.method(fs, "readFile", ((...args: unknown[]) => {
    if (String(args[0]).endsWith(`${digest}.blob`)) blobReads++;
    return Reflect.apply(original, fs, args);
  }) as typeof fs.readFile);
  const cached = new LegacyTaskReader([{ key: "copy", path: root }]), uncached = new LegacyTaskReader([{ key: "copy", path: root }], { beforeRead() {} });
  const first = await cached.read("copy", ID);
  assert.equal(blobReads, 1, "hydrate, claim and referenced-blob checks share one validated disk read");
  assert.deepEqual(await uncached.read("copy", ID), first);
  assert.equal(blobReads, 4, "the injected-reader reference still performs all three original reads");
  const changed = { body: "changed bytes visible in a fresh read" };
  await write(root, `blobs/${ID}/${digest}.blob`, JSON.stringify(changed));
  const fresh = await cached.read("copy", ID);
  assert.equal(blobReads, 5);
  assert.deepEqual((fresh?.session?.artifacts as { content: unknown }[])[0].content, changed);
  assert.deepEqual(await uncached.read("copy", ID), fresh, "bad-byte digest limitations remain in exactly the original order and multiplicity");
  let injectedReads = 0;
  const fault = new LegacyTaskReader([{ key: "copy", path: root }], { beforeRead(_key, relative) {
    if (relative.endsWith(".blob") && ++injectedReads === 3) throw Object.assign(new Error("third-blob-read EIO"), { code: "EIO" });
  } });
  await assert.rejects(fault.read("copy", ID), error => error instanceof LegacyReadIoError && error.code === "EIO");
  assert.equal(injectedReads, 3);
});

test("M14a revision-chain gaps, invalid latest JSON and missing blob are limitations; only a real I/O failure throws", async () => {
  const root = await fixture("limits");
  await revision(root, session());
  await revision(root, { ...session(ID, 2), artifacts: [artifact({ retained: "even with a bad digest" }, "0".repeat(64))] }, "f".repeat(64));
  const reader = new LegacyTaskReader([{ key: "copy", path: root }]);
  const read = await reader.read("copy", ID);
  assert.ok(read?.session);
  assert.equal(read.source.revision, 2);
  assert.ok(read.limits.some(item => item.kind === "revision_chain"));
  assert.ok(read.limits.some(item => item.kind === "envelope"));
  assert.ok(read.limits.some(item => item.kind === "artifact_sha"));
  await write(root, `sessions/${ID}/revision-3.json`, "{ malformed JSON");
  const invalid = await reader.read("copy", ID);
  assert.ok(invalid);
  assert.equal(invalid.session, null);
  assert.equal(invalid.wireBytes.toString(), "{ malformed JSON");
  assert.ok(invalid.limits.some(item => item.kind === "invalid_json"));
  const uncommitted = await reader.read("copy", ID, Number.MAX_SAFE_INTEGER);
  assert.equal(uncommitted?.session, null);
  assert.ok(uncommitted?.limits.some(item => item.kind === "missing_file"));
  const io = new LegacyTaskReader([{ key: "copy", path: root }], { beforeRead: (_key, relative) => { if (relative.endsWith("revision-0.json")) throw Object.assign(new Error("injected physical read failure"), { code: "EIO" }); } });
  await assert.rejects(io.read("copy", ID), error => error instanceof LegacyReadIoError && error.code === "EIO" && error.message.includes("injected physical read failure"));
});

test("M14a fork reads the specified source revision even after its source advanced, verifies snapshots and detects a cycle", async () => {
  const root = await fixture("fork");
  const parentId = "v4-parent", parent = session(parentId), first = await revision(root, parent);
  await revision(root, { ...session(parentId, 1), artifacts: [artifact({ later: "not the pinned source" })] }, first);
  const child = { ...session(), forkedFrom: { sourceSessionId: parentId, sourceRevision: 0, sourceSnapshotSha256: legacySha256(JSON.stringify(parent)), inheritedArtifacts: parent.artifacts.map(({ id, sha256 }) => ({ id, sha256 })), sourceStatus: parent.status, sourceTerminalKind: null, sourceTotalRequests: 0, sourceAttemptCount: 0 } };
  await revision(root, child);
  const reader = new LegacyTaskReader([{ key: "copy", path: root }]);
  const read = await reader.read("copy", ID);
  assert.ok(read);
  assert.equal(read.lineage[0].sourceRevision, 0);
  assert.equal(read.lineage[0].matches, true);
  assert.deepEqual(read.limits, []);
  await revision(root, { ...child, forkedFrom: { ...child.forkedFrom, sourceSessionId: ID } });
  const cycle = await reader.read("copy", ID);
  assert.ok(cycle?.limits.some(item => item.kind === "fork_snapshot" && item.message.includes("cyclic")));
});

test("M14a project journal, project blob claim and original project errors are read without legacy policy imports", async () => {
  const root = await fixture("project");
  await revision(root, session());
  const bytes = Buffer.from("{\"stored\":true}"), sha256 = legacySha256(bytes);
  const blob = { schemaVersion: "v4-blob-ref-v1", sha256, byteLength: bytes.length };
  const project = { schemaVersion: "v4-workspace-project-v1", id: ID, revision: 0, error: "Original project error.", acquisitionReceipt: blob };
  await write(root, `projects/records/${ID}/revision-0.json`, { project, previous: null, sha256: legacySha256(JSON.stringify({ project, previous: null })) });
  await write(root, `projects/records/${ID}/.pending-unpublished`, "broken");
  await write(root, `projects/blobs/${ID}/${sha256}.blob`, bytes.toString());
  await write(root, `projects/blobs/${ID}/claim-0.json`, { schemaVersion: "v4-blob-quota-v1", sessionId: ID, index: 0, previousSha256: null, blob });
  const reader = new LegacyTaskReader([{ key: "copy", path: root }]), read = await reader.read("copy", ID);
  assert.ok(read);
  assert.deepEqual(read.project?.project, project);
  assert.deepEqual(read.originalErrors, [session().error, project.error]);
  assert.deepEqual(read.limits, []);
  await write(root, `projects/records/${ID}/revision-1.json`, { project: { ...project, revision: 1 }, previous: "bad", sha256: "bad" });
  assert.ok((await reader.readProject("copy", ID))?.limits.some(item => item.kind === "project_chain"));
  assert.deepEqual((await reader.readProject("copy", ID, 0))?.project, project);
});

test("M14a reads paths beyond 260 characters and refuses traversal and links", async () => {
  const base = await fixture("long"), root = path.join(base, "a".repeat(90), "b".repeat(90));
  await fs.mkdir(native(root), { recursive: true });
  await revision(root, session());
  assert.ok(path.join(root, `sessions/${ID}/revision-0.json`).length > 260);
  const reader = new LegacyTaskReader([{ key: "copy", path: root }]);
  assert.equal((await reader.read("copy", ID))?.artifacts[0].matches, true);
  await assert.rejects(reader.read("copy", "../escape"), LegacyUnsafePathError);
  await assert.rejects(reader.readStorageFile("copy", "sessions/../settings.json"), LegacyUnsafePathError);
  await assert.rejects(reader.readStorageFile("copy", "automatic-provider/keys.json"), LegacyUnsafePathError);
  const other = await fixture("link-target");
  await fs.symlink(other, native(path.join(root, "sessions", "v4-link")), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(reader.read("copy", "v4-link"), LegacyUnsafePathError);
});

test("M14a M1 copies: 76 stored sessions are read only, and 9c71fb40@r51 has 68 matching canonical artifacts", {
  timeout: 240_000,
  skip: process.env.AP_LW_SOURCE_ONLY_TESTS === "true" && !process.env.AP_LW_LEGACY_FIXTURE_REPOSITORY
    ? "source-only verification excludes the private M1 archive" : false,
}, async () => {
  const base = path.join(LEGACY_REPO, "output", "lightweight-impl", "M1", "l0", "data");
  const reader = new LegacyTaskReader([{ key: "main", path: path.join(base, "main") }, { key: "isolated", path: path.join(base, "isolated") }]);
  await reader.withCanonicalDerivations(async () => {
    const locations = await reader.list();
    assert.equal(locations.filter(item => item.rootKey === "main").length, 72);
    assert.equal(locations.filter(item => item.rootKey === "isolated").length, 4);
    const goldId = "v4-9c71fb40-482f-7236-22d3-9de01c147fed", goldFile = path.join(base, "isolated", "sessions", goldId, "revision-51.json");
    const before = legacySha256(await fs.readFile(goldFile));
    assert.equal(before, "9aa405d6868bb42b63e76556e9f3277bbe415ec4fc4117464b44aeac949d4596");
    const gold = await reader.read("isolated", goldId, 51);
    assert.ok(gold?.session);
    assert.equal(gold.artifacts.length, 68);
    assert.ok(gold.artifacts.every(item => item.matches === true));
    assert.ok(gold.lineage.every(item => item.matches));
    assert.deepEqual(gold.limits, []);
    assert.equal(legacySha256(await fs.readFile(goldFile)), before);
    const summaries = [];
    for (const location of locations) {
      const read = await reader.read(location.rootKey, location.sessionId);
      assert.ok(read?.session, `${location.rootKey}/${location.sessionId} has a stored session`);
      summaries.push({ rootKey: location.rootKey, sessionId: location.sessionId, revision: read.source.revision, artifacts: read.artifacts.length, canonicalMatches: read.artifacts.filter(item => item.matches === true).length, limits: read.limits });
    }
    const evidence = await fixture("m1-copy-result");
    await write(evidence, "reader-results.json", { calls: 0, sessions: summaries.length, gold: { revision: 51, artifacts: 68, canonicalMatches: 68, wireSha256: before }, results: summaries });
  });
});
