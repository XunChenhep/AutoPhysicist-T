import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4WorkspaceProjects, publicDraft, requireV4ProjectId } from "../src/v4/workspaceProjects.js";
import type { SourcePackageInput } from "../src/v4/sourcePackage.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-workspace-projects-test-"));
  const projects = new V4WorkspaceProjects(path.join(root, "drafts"));
  t.after(async () => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-workspace-projects-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  return { root, projects, workspace: path.join(root, "workspace") };
}
const source = (): SourcePackageInput => ({ files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from("Synthetic source: q=2r.").toString("base64") }] });

test("draft catalogue reads are passive and a new draft creates no scientific session or request", async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.projects.list(), []);
  assert.equal(await f.projects.read("v4-12345678-1234-1234-1234-123456789abc"), null);
  await assert.rejects(fs.stat(f.projects.rootPath), { code: "ENOENT" });
  const draft = await f.projects.create(f.workspace);
  assert.equal(draft.revision, 0); assert.equal(draft.sourceInput, null); assert.equal(draft.sourceFiles.length, 0);
  assert(!("totalRequests" in draft)); assert(!("stageId" in draft)); assert(!("manualProvider" in draft));
  assert.deepEqual(await fs.readdir(f.projects.rootPath), ["records"]);
  assert.equal((await f.projects.list()).length, 1);
  const copy = publicDraft(draft); copy.title = "Local copy changed";
  assert.equal((await f.projects.read(draft.id))!.title, "New research project");
  assert(!("sourceInput" in copy)); assert(!("workspacePath" in copy));
});

test("project identities reject traversal, legacy IDs, suffixed paths and arbitrary v4 labels", async t => {
  const f = await fixture(t);
  for (const id of ["../outside", "v4-../outside", "v4-mock", "12345678-1234-1234-1234-123456789abc", "v4-12345678-1234-1234-1234-123456789abc/file", "", "v4-12345678-1234-1234-1234-123456789abc:alternate"]) {
    assert.throws(() => requireV4ProjectId(id), /identity/);
    await assert.rejects(f.projects.read(id), /identity/);
  }
  assert.deepEqual(await fs.readdir(f.root), []);
});

test("concurrent and stale metadata revisions never overwrite accepted project history", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace);
  const outcomes = await Promise.allSettled([
    f.projects.update(initial.id, 0, draft => { draft.title = "First title"; }),
    f.projects.update(initial.id, 0, draft => { draft.title = "Second title"; }),
  ]);
  assert.equal(outcomes.filter(value => value.status === "fulfilled").length, 1);
  assert.equal(outcomes.filter(value => value.status === "rejected").length, 1);
  const saved = (await f.projects.read(initial.id))!;
  assert.equal(saved.revision, 1);
  await assert.rejects(f.projects.update(initial.id, 0, draft => { draft.archived = true; }), /changed|Concurrent/);
  assert.deepEqual(await f.projects.read(initial.id), saved);
  const rawInitial = JSON.parse(await fs.readFile(path.join(f.projects.rootPath, "records", initial.id, "revision-0.json"), "utf8"));
  assert.equal(rawInitial.project.title, initial.title);
});

test("source removal only unlinks the new draft revision; original bytes and earlier revisions stay recoverable", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace), input = source();
  const registered = await f.projects.saveSource(initial, input, { syntheticReceipt: true });
  assert(registered.sourceInput); assert(registered.acquisitionReceipt);
  assert.equal(registered.sourceFiles[0].rawSha256, createHash("sha256").update(Buffer.from(input.files[0].contentBase64, "base64")).digest("hex"));
  const before = await fs.readFile(path.join(f.projects.rootPath, "records", initial.id, "revision-1.json"));
  const removed = await f.projects.saveSource(registered, { files: [] });
  assert.deepEqual(removed.sourceFiles, []); assert.deepEqual(await f.projects.source(removed), { files: [] });
  assert.deepEqual(await f.projects.source(registered), input);
  assert.deepEqual(await fs.readFile(path.join(f.projects.rootPath, "records", initial.id, "revision-1.json")), before);
  assert.equal((await f.projects.blobs.read(initial.id, registered.acquisitionReceipt)).toString("utf8"), JSON.stringify({ syntheticReceipt: true }));
});

test("stale source save does not change current source and its orphaned input remains recoverable", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace);
  const current = await f.projects.saveSource(initial, source());
  await assert.rejects(f.projects.saveSource(initial, { files: [{ ...source().files[0], fileName: "other.tex" }] }), /changed/);
  assert.deepEqual(await f.projects.read(initial.id), current);
  assert.deepEqual(await f.projects.source(current), source());
});

test("corrupt, missing and renamed draft revisions fail closed without deleting source bytes", async t => {
  for (const mode of ["corrupt", "gap", "malformed-name"]) await t.test(mode, async sub => {
    const f = await fixture(sub), initial = await f.projects.create(f.workspace);
    const registered = await f.projects.saveSource(initial, source());
    const directory = path.join(f.projects.rootPath, "records", initial.id);
    if (mode === "corrupt") {
      const filename = path.join(directory, "revision-1.json");
      const record = JSON.parse(await fs.readFile(filename, "utf8")); record.project.title = "Unhashed mutation";
      await fs.writeFile(filename, JSON.stringify(record));
    } else if (mode === "gap") await fs.rename(path.join(directory, "revision-0.json"), path.join(directory, ".pending-preserved-initial"));
    else await fs.writeFile(path.join(directory, "revision-invalid.json"), "{}");
    await assert.rejects(f.projects.read(initial.id), /integrity|gap|journal/);
    assert.deepEqual(await f.projects.source(registered), source());
  });
});

test("archive and restore are immutable display actions, not source deletion", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace);
  const registered = await f.projects.saveSource(initial, source());
  const archived = await f.projects.update(initial.id, registered.revision, item => { item.archived = true; });
  assert.equal(archived.archived, true); assert.deepEqual(await f.projects.source(archived), source());
  const restored = await f.projects.update(initial.id, archived.revision, item => { item.archived = false; });
  assert.equal(restored.archived, false); assert.deepEqual(restored.sourceInput, registered.sourceInput);
});

test("source save freezes caller input before its first persistence await", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace), input = source();
  const original = structuredClone(input), put = f.projects.blobs.put.bind(f.projects.blobs);
  let ready!: () => void, release!: () => void;
  const began = new Promise<void>(resolve => { ready = resolve; });
  const unblock = new Promise<void>(resolve => { release = resolve; });
  f.projects.blobs.put = async (id, bytes) => { const ref = await put(id, bytes); ready(); await unblock; return ref; };
  const operation = f.projects.saveSource(initial, input);
  await began;
  input.files[0].fileName = "mutated.tex";
  input.files[0].contentBase64 = Buffer.from("MUTATED during persistence").toString("base64");
  release();
  const saved = await operation;
  assert.deepEqual(await f.projects.source(saved), original);
  assert.equal(saved.sourceFiles[0].fileName, original.files[0].fileName);
  assert.equal(saved.sourceFiles[0].rawBytes, Buffer.from(original.files[0].contentBase64, "base64").byteLength);
});

test("changing source invalidates a previous prepared seed before a second preparation publication can occur", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace);
  let saved = await f.projects.saveSource(initial, source());
  const oldSeed = await f.projects.blobs.put(saved.id, Buffer.from(JSON.stringify({ syntheticPreparedSeed: "old source" })));
  saved = await f.projects.update(saved.id, saved.revision, item => { item.preparedSeed = oldSeed; });
  const nextSource = source(); nextSource.files[0].contentBase64 = Buffer.from("Changed synthetic source").toString("base64");
  const changed = await f.projects.saveSource(saved, nextSource);
  assert.equal(changed.preparedSeed, undefined);
  assert.deepEqual(await f.projects.source(changed), nextSource);
  assert.equal((await f.projects.blobs.read(saved.id, oldSeed)).toString("utf8"), JSON.stringify({ syntheticPreparedSeed: "old source" }));
  const historical = JSON.parse(await fs.readFile(path.join(f.projects.rootPath, "records", saved.id, `revision-${saved.revision}.json`), "utf8"));
  assert.deepEqual(historical.project.preparedSeed, oldSeed);
});

test("malformed metadata, duplicate authors and invalid source bytes cannot publish a draft revision", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace);
  await assert.rejects(f.projects.update(initial.id, initial.revision, item => { item.title = ""; }), /metadata/);
  const author = { id: "author", name: "Author", affiliation: "", address: "", email: "", orcid: "", fund: "" };
  await assert.rejects(f.projects.update(initial.id, initial.revision, item => { item.authors = [author, author]; }), /unique/);
  await assert.rejects(f.projects.saveSource(initial, { files: [{ ...source().files[0], contentBase64: "invalid-base64" }] }), /canonical/);
  await assert.rejects(f.projects.saveSource(initial, { files: [source().files[0], source().files[0]] }), /unique/);
  assert.deepEqual(await f.projects.read(initial.id), initial);
  await assert.rejects(f.projects.create("relative-path"), /absolute/);
});

test("unexpected journal files cannot hide a broken draft behind an apparently valid latest revision", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace);
  await fs.writeFile(path.join(f.projects.rootPath, "records", initial.id, "unexpected.json"), "{}");
  await assert.rejects(f.projects.read(initial.id), /journal/);
});

test("optional prepared seeds and four bounded retrieval claims survive display-only changes", async t => {
  const f = await fixture(t), initial = await f.projects.create(f.workspace);
  const ref = await f.projects.blobs.put(initial.id, Buffer.from("Synthetic receipt"));
  const saved = await f.projects.update(initial.id, initial.revision, item => {
    item.preparedSeed = ref;
    item.retrievalClaims = [{ id: "synthetic-claim", state: "recorded", receipt: ref }];
  });
  const renamed = await f.projects.update(saved.id, saved.revision, item => { item.title = "Renamed"; });
  assert.deepEqual(renamed.preparedSeed, ref); assert.deepEqual(renamed.retrievalClaims, saved.retrievalClaims);
  await assert.rejects(f.projects.update(renamed.id, renamed.revision, item => { item.retrievalClaims = [1, 2, 3, 4, 5].map(id => ({ id: String(id), state: "claimed" })); }), /bounded/);
});
