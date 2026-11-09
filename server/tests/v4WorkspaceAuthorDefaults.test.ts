import assert from "node:assert/strict";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import type { AppSettings, AuthorProfile } from "../src/types.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4Controller } from "../src/v4/controller.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createV4Router } from "../src/v4/routes.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { createSettingsAuthorDefaults, type V4WorkspaceAuthorDefaults } from "../src/v4/workspaceAuthorDefaults.js";
import { V4WorkspaceMetadataStore, type V4WorkspaceMetadataSnapshot } from "../src/v4/workspaceMetadata.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";

const first: AuthorProfile = { id: "first-author", name: "First Researcher", affiliation: "Example Institute", address: "Example address",
  email: "first@example.invalid", orcid: "0000-0000-0000-0001", fund: "Example funding" };
const second: AuthorProfile = { ...first, id: "second-author", name: "Second Researcher", email: "second@example.invalid" };
const projectRoute = "/api/v4/workspace/projects";
type Envelope = Awaited<ReturnType<V4OriginalWorkspaceRuntime["read"]>>;

async function fixture(t: TestContext, initialAuthors?: AuthorProfile[]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-author-defaults-test-"));
  const settingsPath = path.join(root, "settings.json"), workspacePath = path.join(root, "workspace");
  await fs.writeFile(settingsPath, JSON.stringify({ workspacePath, ...(initialAuthors ? { defaultAuthors: initialAuthors } : {}) }));
  let settingsWrites = 0, forbiddenCalls = 0;
  const forbidden = async (): Promise<never> => { forbiddenCalls++; throw new Error("Research, providers, models and retrieval are forbidden in author preference tests."); };
  const storage = {
    loadSettings: async (): Promise<AppSettings> => JSON.parse(await fs.readFile(settingsPath, "utf8")) as AppSettings,
    saveSettings: async (settings: AppSettings): Promise<AppSettings> => {
      settingsWrites++;
      await fs.writeFile(settingsPath, JSON.stringify(settings));
      return storage.loadSettings();
    },
  };
  const runtimes: V4OriginalWorkspaceRuntime[] = [], controllers: V4Controller[] = [];
  const makeRuntime = (authorDefaults = createSettingsAuthorDefaults(storage)) => {
    const controller = new V4Controller({ store: new V4SessionStore(path.join(root, "sessions")),
      provider: { mode: "simulation", complete: forbidden } });
    const projects = new V4WorkspaceProjects(path.join(root, "projects"));
    const metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
    const driver = new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller,
      readModels: forbidden, resolveModel: forbidden, fetch: forbidden });
    const runtime = new V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, authorDefaults,
      readModels: forbidden, workspacePath: async () => workspacePath, acquire: forbidden, retrieve: forbidden, retrieveFullText: forbidden });
    runtimes.push(runtime); controllers.push(controller);
    return { runtime, controller, projects, metadata, authorDefaults };
  };
  const initial = makeRuntime();
  const app = express(); app.use(express.json());
  app.use(projectRoute, createOriginalWorkspaceRouter(initial.runtime));
  app.use("/api/v4", createV4Router(initial.controller, { workspaceMetadataStore: initial.metadata, authorDefaults: initial.authorDefaults }));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(async () => {
    runtimes.forEach(runtime => runtime.dispose()); controllers.forEach(controller => controller.dispose());
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^v4-author-defaults-test-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    assert.equal(forbiddenCalls, 0, "Saving and inheriting authors must not start any research or read model credentials.");
  });
  const request = async <T = Envelope>(url: string, method = "GET", body?: unknown, expectedStatus = 200): Promise<T> => {
    const response = await fetch(`${origin}${url}`, { method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    const text = await response.text(); assert.equal(response.status, expectedStatus, text);
    return JSON.parse(text) as T;
  };
  const create = () => request(projectRoute, "POST", {}, 201);
  const formal = () => initial.controller.create({ seed: { scenario: "success", sourceText: "Synthetic author preference fixture." } });
  return { ...initial, root, storage, makeRuntime, request, create, formal, settingsWrites: () => settingsWrites };
}

test("author defaults adapter preserves complete profiles and settings, clones values, and treats legacy blank profiles as empty", async () => {
  let settings: AppSettings = { workspacePath: path.resolve(os.tmpdir(), "author-settings-fixture") };
  const defaults = createSettingsAuthorDefaults({ loadSettings: async () => settings, saveSettings: async value => (settings = value) });
  assert.deepEqual(await defaults.read(), []);
  settings.defaultAuthors = [{ id: "legacy-blank", name: " ", affiliation: "", address: "\t", email: "", orcid: "", fund: "" }];
  assert.deepEqual(await defaults.read(), []);
  const supplied = [structuredClone(first), { ...second, name: "", affiliation: "", address: "", email: "", orcid: "", fund: "" }];
  const expected = structuredClone(supplied), originalWorkspace = settings.workspacePath;
  await defaults.save(supplied);
  supplied[0].name = "Caller mutation after save";
  assert.deepEqual(settings.defaultAuthors, expected);
  const read = await defaults.read(); read[0].fund = "Caller mutation after read";
  assert.deepEqual(settings.defaultAuthors, expected);
  assert.equal(settings.workspacePath, originalWorkspace);
  await defaults.save([]);
  assert.deepEqual(settings.defaultAuthors, []);
  assert.deepEqual(await defaults.read(), []);
});

test("New Project inherits saved authors before and after a draft save and runtime restart without changing old projects", async t => {
  const f = await fixture(t, [first]);
  const old = (await f.create()).draft!;
  assert.equal(old.revision, 0); assert.deepEqual(old.authors, [first]); assert.equal(f.settingsWrites(), 0);
  const edited = await f.request(`${projectRoute}/${old.id}`, "PATCH", { expectedRevision: old.revision, authors: [second] });
  assert.deepEqual(edited.draft!.authors, [second]); assert.equal(f.settingsWrites(), 1);
  const restarted = f.makeRuntime();
  assert.deepEqual((await restarted.runtime.read(old.id)).draft!.authors, [second]);
  const next = (await restarted.runtime.create()).draft!;
  assert.equal(next.revision, 0); assert.deepEqual(next.authors, [second]);
  await restarted.runtime.edit(next.id, { expectedRevision: next.revision, authors: [first, second] });
  assert.deepEqual((await f.projects.read(old.id))!.authors, [second]);
  const beforeNonAuthorEdits = f.settingsWrites();
  const renamed = await f.runtime.edit(old.id, { expectedRevision: edited.draft!.revision, title: "Renamed old project" });
  await f.runtime.edit(old.id, { expectedRevision: renamed.draft!.revision, archived: true });
  assert.equal(f.settingsWrites(), beforeNonAuthorEdits);
  assert.deepEqual((await f.create()).draft!.authors, [first, second]);
  assert.equal((await f.storage.loadSettings()).workspacePath, path.join(f.root, "workspace"));
  assert.deepEqual((await f.controller.list()).sessions, []);
});

test("formal author saves set future defaults; title, archive and internal metadata copies preserve the latest preference and scientific snapshots", async t => {
  const f = await fixture(t, [first]), old = (await f.create()).draft!, formal = await f.formal();
  const endpoint = `/api/v4/workspace/metadata/${formal.id}`;
  let snapshot = await f.request<V4WorkspaceMetadataSnapshot>(endpoint, "PATCH", { expectedRevision: 0, authors: [second] });
  assert.equal(f.settingsWrites(), 1);
  assert.deepEqual((await f.makeRuntime().runtime.create()).draft!.authors, [second]);
  assert.deepEqual((await f.projects.read(old.id))!.authors, [first]);
  snapshot = await f.request(endpoint, "PATCH", { expectedRevision: snapshot.revision, title: "Formal title" });
  snapshot = await f.request("/api/v4/workspace/archive", "POST", { expectedRevision: snapshot.revision, sessionIds: [formal.id], archived: true });
  const copied = await f.formal();
  await f.metadata.edit(copied.id, { expectedRevision: snapshot.revision, title: "Internal activation copy", authors: [first] }, id => f.controller.read(id));
  assert.equal(f.settingsWrites(), 1);
  assert.deepEqual((await f.create()).draft!.authors, [second]);
  assert.deepEqual((await f.metadata.read()).items.find(item => item.sessionId === formal.id)!.authors, [second]);
  assert.deepEqual(await f.controller.read(formal.id), formal);
  assert.deepEqual(await f.controller.read(copied.id), copied);
  const revision = (await f.metadata.read()).revision;
  await f.request(endpoint, "PATCH", { expectedRevision: revision, authors: [] });
  assert.deepEqual((await f.makeRuntime().runtime.create()).draft!.authors, []);
  assert.deepEqual((await f.projects.read(old.id))!.authors, [first]);
  assert.deepEqual(await f.controller.read(formal.id), formal);
});

test("explicit draft clear persists while stale and invalid draft or formal edits never replace author defaults", async t => {
  const f = await fixture(t, [first]), old = (await f.create()).draft!;
  const cleared = await f.request(`${projectRoute}/${old.id}`, "PATCH", { expectedRevision: old.revision, authors: [] });
  assert.deepEqual(cleared.draft!.authors, []);
  assert.deepEqual((await f.makeRuntime().runtime.create()).draft!.authors, []);
  const writes = f.settingsWrites(), before = await f.projects.read(old.id);
  await f.request(`${projectRoute}/${old.id}`, "PATCH", { expectedRevision: old.revision, authors: [second] }, 409);
  await f.request(`${projectRoute}/${old.id}`, "PATCH", { expectedRevision: cleared.draft!.revision, authors: [first, first] }, 400);
  assert.deepEqual(await f.projects.read(old.id), before);
  const formal = await f.formal(), endpoint = `/api/v4/workspace/metadata/${formal.id}`;
  const metadata = await f.metadata.read();
  await f.request(endpoint, "PATCH", { expectedRevision: metadata.revision + 1, authors: [second] }, 409);
  await f.request(endpoint, "PATCH", { expectedRevision: metadata.revision, authors: [{ id: "incomplete", name: "Invalid" }] }, 400);
  assert.equal(f.settingsWrites(), writes);
  assert.deepEqual(await f.metadata.read(), metadata);
  assert.deepEqual(await f.controller.read(formal.id), formal);
  assert.deepEqual((await f.create()).draft!.authors, []);
});

test("New Project validates inherited profiles before publishing and failed preference reads leave no partial draft", async t => {
  const f = await fixture(t);
  const invalid: V4WorkspaceAuthorDefaults = { read: async () => [first, first], save: async () => { throw new Error("Unexpected save"); } };
  await assert.rejects(f.makeRuntime(invalid).runtime.create(), /author/i);
  assert.deepEqual(await f.projects.list(), []);
  await assert.rejects(fs.stat(path.join(f.projects.rootPath, "records")), { code: "ENOENT" });
  const unavailable: V4WorkspaceAuthorDefaults = { ...invalid, read: async () => { throw new Error("Synthetic settings read failure"); } };
  await assert.rejects(f.makeRuntime(unavailable).runtime.create(), /Synthetic settings read failure/);
  assert.deepEqual(await f.projects.list(), []);
  const created = (await f.create()).draft!;
  assert.equal(created.revision, 0); assert.deepEqual(created.authors, []); assert.equal(f.settingsWrites(), 0);
});

test("author preference write failures explain that the project save was retained without pretending future defaults were saved", async () => {
  const settings: AppSettings = { workspacePath: path.resolve(os.tmpdir(), "author-preference-failure"), defaultAuthors: [first] };
  const defaults = createSettingsAuthorDefaults({ loadSettings: async () => structuredClone(settings),
    saveSettings: async () => { throw new Error("Synthetic read-only settings file"); } });
  await assert.rejects(defaults.save([second]), /saved for this project.*could not be remembered.*Save Authors again/);
  assert.deepEqual(await defaults.read(), [first]);
});
