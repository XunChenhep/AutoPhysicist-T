import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore, V4StoreConflictError, V4StoreIntegrityError } from "../src/v4/sessionStore.js";
import { V4MockProvider } from "../src/v4/mockProvider.js";
import { createV4Router } from "../src/v4/routes.js";
import { V4WorkspaceMetadataStore, type V4WorkspaceMetadataSnapshot } from "../src/v4/workspaceMetadata.js";

const author = { id: "author-1", name: "Researcher One", affiliation: "Research Institute", address: "", email: "", orcid: "", fund: "" };

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-display-metadata-"));
  const raw = new V4SessionStore(path.join(root, "sessions"));
  const provider = new V4MockProvider();
  const controller = new V4Controller({ store: raw, provider });
  const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata"), now: () => 12345 });
  const app = express();
  // Let primitive JSON reach the route validator; the production parser may reject it earlier.
  app.use(express.json({ strict: false }));
  app.use("/api/v4", createV4Router(controller, { workspaceMetadataStore: metadata }));
  app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    void _next;
    response.status(500).json({ error: error.message, unhandled: true });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
  t.after(async () => {
    controller.dispose();
    await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith("ap-v4-display-metadata-"));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const request = (url: string, method = "GET", body?: unknown) => fetch(`${origin}${url}`, {
    method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const create = () => controller.create({ seed: { scenario: "success", sourceText: "Scientific source stays immutable." } });
  const journal = async (id: string) => {
    const directory = path.join(raw.rootPath, id);
    return Promise.all((await fs.readdir(directory)).sort().map(async name => ({ name, bytes: (await fs.readFile(path.join(directory, name))).toString("base64") })));
  };
  const read = async () => {
    const response = await request("/workspace/metadata");
    assert.equal(response.status, 200);
    return await response.json() as V4WorkspaceMetadataSnapshot;
  };
  return { root, raw, provider, controller, metadata, request, create, journal, read };
}

test("workspace metadata: reads are passive and absent roots remain absent", async t => {
  const f = await fixture(t);
  assert.deepEqual(await f.read(), { schemaVersion: "v4-workspace-metadata-v1", revision: 0, items: [], audit: [] });
  assert.equal((await f.request("/workspace/metadata/v4-missing")).status, 404);
  await assert.rejects(fs.stat(f.metadata.rootPath), { code: "ENOENT" });
  await assert.rejects(fs.stat(f.raw.rootPath), { code: "ENOENT" });
  assert.equal(f.provider.calls.length, 0);
});

test("workspace metadata: defaults and user title/authors are separate from unchanged scientific journals", async t => {
  const f = await fixture(t);
  const session = await f.create();
  const before = await f.journal(session.id);
  const response = await f.request(`/workspace/metadata/${session.id}`);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { schemaVersion: "v4-workspace-metadata-v1", revision: 0,
    item: { sessionId: session.id, title: null, authors: [], archived: false, updatedAt: null } });
  await assert.rejects(fs.stat(f.metadata.rootPath), { code: "ENOENT" });
  const saved = await f.request(`/workspace/metadata/${session.id}`, "PATCH", { expectedRevision: 0, title: "Display title", authors: [author] });
  assert.equal(saved.status, 200);
  const snapshot = await saved.json() as V4WorkspaceMetadataSnapshot;
  assert.equal(snapshot.revision, 1);
  assert.deepEqual(snapshot.items, [{ sessionId: session.id, title: "Display title", authors: [author], archived: false, updatedAt: 12345 }]);
  assert.deepEqual(snapshot.audit, [{ revision: 1, at: 12345, action: "edit", sessionIds: [session.id], sessionRevisions: { [session.id]: session.revision } }]);
  assert.deepEqual(await f.journal(session.id), before);
  assert.deepEqual(await f.controller.read(session.id), session);
  const list = await (await f.request("/sessions")).json() as { sessions: Array<{ title: string }> };
  assert.equal(list.sessions[0].title, session.id, "Scientific list remains a raw projection; the UI combines metadata explicitly.");
  assert.equal(f.provider.calls.length, 0);
});

test("workspace metadata: patch preserves unspecified fields and never changes existing archive state", async t => {
  const f = await fixture(t);
  const session = await f.create();
  assert.equal((await f.request(`/workspace/metadata/${session.id}`, "PATCH", { expectedRevision: 0, title: "First", authors: [author] })).status, 200);
  assert.equal((await f.request("/workspace/archive", "POST", { expectedRevision: 1, sessionIds: [session.id], archived: true })).status, 200);
  assert.equal((await f.request(`/workspace/metadata/${session.id}`, "PATCH", { expectedRevision: 2, title: "Second" })).status, 200);
  const snapshot = await f.read();
  assert.equal(snapshot.items[0].title, "Second");
  assert.equal(snapshot.items[0].archived, true);
  assert.deepEqual(snapshot.items[0].authors, [author]);
  assert.equal((await f.request(`/workspace/metadata/${session.id}`, "PATCH", { expectedRevision: 3, authors: [] })).status, 200);
  assert.deepEqual((await f.read()).items[0].authors, []);
});

test("workspace metadata: archive and restore are atomic multi-project visibility changes, not research deletion or stopping", async t => {
  const f = await fixture(t);
  const sessions = await Promise.all([f.create(), f.create()]);
  const before = await Promise.all(sessions.map(session => f.journal(session.id)));
  const ids = sessions.map(session => session.id);
  const saved = await f.request("/workspace/archive", "POST", { expectedRevision: 0, sessionIds: ids, archived: true });
  assert.equal(saved.status, 200);
  const snapshot = await saved.json() as V4WorkspaceMetadataSnapshot;
  assert.equal(snapshot.revision, 1);
  assert.equal(snapshot.audit.length, 1);
  assert.deepEqual(snapshot.audit[0].sessionIds, ids);
  assert.ok(snapshot.items.every(item => item.archived));
  assert.equal((await f.request("/workspace/archive", "POST", { expectedRevision: 1, sessionIds: ids, archived: false })).status, 200);
  const restored = await f.read();
  assert.equal(restored.revision, 2);
  assert.ok(restored.items.every(item => !item.archived));
  assert.deepEqual(await Promise.all(sessions.map(session => f.journal(session.id))), before);
  assert.deepEqual(await Promise.all(ids.map(id => f.controller.read(id))), sessions);
  assert.equal(f.provider.calls.length, 0);
});

test("workspace metadata: one running or waiting-manual target rejects the whole archive batch", async t => {
  for (const status of ["running", "paused"] as const) {
    const f = await fixture(t);
    const first = await f.create();
    const second = await f.create();
    const active = { ...second, revision: second.revision + 1, status, activeAttemptId: "explicit-active-request" };
    await f.raw.commit(second.id, second.revision, active);
    const before = await Promise.all([f.journal(first.id), f.journal(second.id)]);
    const response = await f.request("/workspace/archive", "POST", { expectedRevision: 0, sessionIds: [first.id, second.id], archived: true });
    assert.equal(response.status, 409);
    assert.match(JSON.stringify(await response.json()), /does not stop research/);
    assert.equal((await f.read()).revision, 0);
    await assert.rejects(fs.stat(f.metadata.rootPath), { code: "ENOENT" });
    assert.deepEqual(await Promise.all([f.journal(first.id), f.journal(second.id)]), before);
  }
});

test("workspace metadata: missing one project prevents a partial archive or accidental draft creation", async t => {
  const f = await fixture(t);
  const session = await f.create();
  assert.equal((await f.request("/workspace/archive", "POST", { expectedRevision: 0, sessionIds: [session.id, "v4-missing"], archived: true })).status, 404);
  assert.equal((await f.request("/workspace/metadata/v4-missing", "PATCH", { expectedRevision: 0, title: "Not a draft" })).status, 404);
  assert.equal((await f.read()).revision, 0);
  await assert.rejects(fs.stat(f.metadata.rootPath), { code: "ENOENT" });
});

test("workspace metadata: stale revisions and duplicate clicks never overwrite newer edits", async t => {
  const f = await fixture(t);
  const session = await f.create();
  const body = { expectedRevision: 0, title: "First" };
  assert.equal((await f.request(`/workspace/metadata/${session.id}`, "PATCH", body)).status, 200);
  assert.equal((await f.request(`/workspace/metadata/${session.id}`, "PATCH", body)).status, 409);
  assert.equal((await f.request("/workspace/archive", "POST", { expectedRevision: 0, sessionIds: [session.id], archived: true })).status, 409);
  assert.equal((await f.read()).revision, 1);
  assert.equal((await f.read()).items[0].title, "First");
  assert.equal((await f.read()).items[0].archived, false);
});

test("workspace metadata: concurrent independent store instances have exactly one atomic publication winner", async t => {
  const f = await fixture(t);
  const session = await f.create();
  const second = new V4WorkspaceMetadataStore({ rootPath: f.metadata.rootPath });
  const results = await Promise.allSettled([f.metadata.edit(session.id, { expectedRevision: 0, title: "A" }, id => f.controller.read(id)),
    second.edit(session.id, { expectedRevision: 0, title: "B" }, id => f.controller.read(id))]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const rejected = results.find(result => result.status === "rejected") as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof V4StoreConflictError);
  assert.equal((await f.read()).revision, 1);
  assert.ok(["A", "B"].includes((await f.read()).items[0].title!));
});

test("workspace metadata: a research revision change during preparation aborts without publishing metadata", async t => {
  const f = await fixture(t);
  const session = await f.create();
  let reads = 0;
  await assert.rejects(f.metadata.archive({ expectedRevision: 0, sessionIds: [session.id], archived: true }, async () =>
    ({ ...session, revision: session.revision + (reads++ > 0 ? 1 : 0) })), V4StoreConflictError);
  assert.equal((await f.read()).revision, 0);
  await assert.rejects(fs.stat(f.metadata.rootPath), { code: "ENOENT" });
});

test("workspace metadata: mutation payloads are exact, bounded and cannot replace scientific fields", async t => {
  const f = await fixture(t);
  const session = await f.create();
  const badPatches = [null, [], {}, { title: "No revision" }, { expectedRevision: -1, title: "Bad" },
    { expectedRevision: 0, title: "" }, { expectedRevision: 0, title: "x".repeat(501) }, { expectedRevision: 0, title: "Bad\nTitle" },
    { expectedRevision: 0, title: "Valid", totalRequests: 0 }, { expectedRevision: 0, authors: ["Researcher"] },
    { expectedRevision: 0, authors: [{ name: "Incomplete" }] }, { expectedRevision: 0, authors: [author, author] },
    { expectedRevision: 0, authors: [{ ...author, privateKey: "No extra fields" }] }, { expectedRevision: 0, archived: true }];
  for (const body of badPatches) assert.equal((await f.request(`/workspace/metadata/${session.id}`, "PATCH", body)).status, 400, JSON.stringify(body));
  const badArchives = [{ expectedRevision: 0, sessionIds: [], archived: true }, { expectedRevision: 0, sessionIds: [session.id, session.id], archived: true },
    { expectedRevision: 0, sessionIds: ["../other"], archived: true }, { expectedRevision: 0, sessionIds: ["legacy-id"], archived: true },
    { expectedRevision: 0, sessionIds: [session.id], archived: "yes" }, { expectedRevision: 0, sessionIds: [session.id], archived: true, deleteFiles: true }];
  for (const body of badArchives) assert.equal((await f.request("/workspace/archive", "POST", body)).status, 400, JSON.stringify(body));
  assert.equal((await f.read()).revision, 0);
  assert.deepEqual(await f.controller.read(session.id), session);
});

test("workspace metadata: unsafe route IDs reject before storage reads or writes", async t => {
  const f = await fixture(t);
  for (const id of ["legacy-session", "CON", "v4-a%2Fb", "v4-%2e%2e", "v4-a.json"]) {
    assert.equal((await f.request(`/workspace/metadata/${id}`)).status, 400);
    assert.equal((await f.request(`/workspace/metadata/${id}`, "PATCH", { expectedRevision: 0, title: "No" })).status, 400);
  }
  await assert.rejects(fs.stat(f.metadata.rootPath), { code: "ENOENT" });
});

test("workspace metadata: corruption is explicit and never replaced by empty metadata or a repair", async t => {
  const f = await fixture(t);
  const session = await f.create();
  await f.metadata.edit(session.id, { expectedRevision: 0, title: "Original" }, id => f.controller.read(id));
  const filename = path.join(f.metadata.rootPath, "event-1.json");
  const original = await fs.readFile(filename, "utf8");
  await fs.writeFile(filename, original.replace('"Original"', '"Tampered"'), "utf8");
  const corrupted = await fs.readFile(filename, "utf8");
  const response = await f.request("/workspace/metadata");
  assert.equal(response.status, 500);
  assert.equal((await response.json() as { code: string }).code, "v4_store_integrity_error");
  assert.equal((await f.request(`/workspace/metadata/${session.id}`, "PATCH", { expectedRevision: 1, title: "Overwrite" })).status, 500);
  assert.equal(await fs.readFile(filename, "utf8"), corrupted);
  assert.deepEqual(await f.controller.read(session.id), session);
});

test("workspace metadata: journal gaps and symlinked directories fail closed without touching target content", async t => {
  const f = await fixture(t);
  const session = await f.create();
  await f.metadata.edit(session.id, { expectedRevision: 0, title: "Original" }, id => f.controller.read(id));
  await fs.rename(path.join(f.metadata.rootPath, "event-1.json"), path.join(f.metadata.rootPath, "event-2.json"));
  await assert.rejects(f.metadata.read(), V4StoreIntegrityError);
  const link = path.join(f.root, "linked-metadata");
  try { await fs.symlink(f.metadata.rootPath, link, process.platform === "win32" ? "junction" : "dir"); }
  catch (error) { if (["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) { t.diagnostic("Symlink creation unavailable on this host."); return; } throw error; }
  const linked = new V4WorkspaceMetadataStore({ rootPath: link });
  await assert.rejects(linked.read(), V4StoreIntegrityError);
  await assert.rejects(linked.edit(session.id, { expectedRevision: 0, title: "Unsafe" }, id => f.controller.read(id)), V4StoreIntegrityError);
  assert.deepEqual((await fs.readdir(f.metadata.rootPath)).sort(), ["event-2.json"]);
});

test("workspace metadata: constructor and unpublished pending entries never create accepted metadata", async t => {
  const f = await fixture(t);
  await fs.mkdir(f.metadata.rootPath);
  await fs.writeFile(path.join(f.metadata.rootPath, ".pending-interrupted-write"), "unfinished", "utf8");
  const snapshot = await f.read();
  assert.equal(snapshot.revision, 0);
  assert.deepEqual(snapshot.items, []);
  assert.deepEqual(await fs.readdir(f.metadata.rootPath), [".pending-interrupted-write"]);
});
