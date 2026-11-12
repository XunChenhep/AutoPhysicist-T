import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import express from "express";
import { createLightweightLegacyReadRouter, legacyRootsFromEnvironment } from "../../src/lightweightLegacyReads.js";
import { LegacyTaskReader, legacySha256 } from "../../src/lightweight/legacy/taskReader.js";
import { buildLegacyRootIndex, writeLegacyRootIndex } from "../../src/lightweight/legacy/rootIndex.js";
import { tempDirectory } from "./helpers/taskFixture.js";

async function fixture(t: Parameters<typeof tempDirectory>[0], storedError: string | null = "Preserved original error") {
  const root = await tempDirectory(t), id = "v4-historical-read", session = { id, revision: 0, status: "terminal", stageId: "evidence_synthesis", stageProtocolId: "manual-research-v1",
    createdAt: 1, lastObservedAt: 2, totalRequests: 3, terminal: { kind: "technical_stop" }, title: "Stored display label", stages: {}, artifacts: [], attempts: [], error: storedError };
  const file = path.join(root, "sessions", id, "revision-0.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  const bytes = Buffer.from(JSON.stringify({ schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: id, revision: 0,
    previousSha256: null, payloadSha256: legacySha256(JSON.stringify(session)), session }));
  await fs.writeFile(file, bytes);
  return { root, id, file, bytes, session, reader: new LegacyTaskReader([{ key: "copy", path: root }]) };
}

test("route-layer fallback retains historical science and original error without old recovery advice becoming a control", async t => {
  const f = await fixture(t), app = express();
  app.use("/api/v4", createLightweightLegacyReadRouter(f.reader, { project: async () => { throw new Error("Old policy rejects this stored shape"); }, session: async () => null }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const reply = await fetch(`http://127.0.0.1:${address.port}/api/v4/workspace/projects/${f.id}`).then(r => r.json());
  assert.deepEqual(reply.session, f.session);
  assert.equal(reply.legacyStorage.fallbackUsed, true);
  assert.equal(reply.legacyStorage.normalReadError, "Old policy rejects this stored shape");
  assert.match(reply.runtime.error, /read only/);
  assert.match(reply.runtime.error, /Preserved original error/);
  assert.equal(reply.runtime.busy, false);
  assert.equal(reply.runtime.autoResearchEnabled, false);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});

test("normal controller reading wins; storage adds provenance and never repairs its scientific values", async t => {
  const f = await fixture(t), normal = { ...f.session, normalReaderMarker: "normal" }, app = express();
  app.use(createLightweightLegacyReadRouter(f.reader, { project: async () => ({ session: normal, runtime: { error: "Retired retry recommendation", selectedModelId: "old" } }), session: async () => normal }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const project = await fetch(`${base}/workspace/projects/${f.id}`).then(r => r.json());
  assert.deepEqual(project.session, normal);
  assert.equal(project.legacyStorage.fallbackUsed, false);
  assert.equal(project.legacyStorage.originalRuntimeError, "Retired retry recommendation");
  assert.match(project.runtime.error, /Retired recovery actions are not available/);
  assert.deepEqual(await fetch(`${base}/sessions/${f.id}`).then(r => r.json()), normal);
});

test("a healthy historical read keeps the read-only notice separate from real runtime errors", async t => {
  const f = await fixture(t, null), app = express();
  app.use(createLightweightLegacyReadRouter(f.reader, { project: async () => ({ session: f.session, runtime: { error: null, selectedModelId: "old" } }), session: async () => f.session }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const response = await fetch(`http://127.0.0.1:${address.port}/workspace/projects/${f.id}`), reply = await response.json();
  assert.equal(response.status, 200);
  assert.equal(reply.runtime.error, null);
  assert.match(reply.runtime.readOnlyNotice, /Retired recovery actions are not available/);
  assert.equal(reply.runtime.busy, false);
  assert.equal(reply.runtime.autoResearchEnabled, false);
  assert.equal(reply.legacyStorage.storageReadOnly, true);
  assert.deepEqual(reply.legacyStorage.originalErrors, []);
  assert.deepEqual(reply.session, f.session);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});

test("external roots must be explicit and plain registry entries", () => {
  assert.deepEqual(legacyRootsFromEnvironment("C:/new/app-data/v4", undefined), [{ key: "main", path: "C:/new/app-data/v4" }]);
  assert.throws(() => legacyRootsFromEnvironment("C:/new", '{"path":"C:/old"}'));
  assert.throws(() => legacyRootsFromEnvironment("C:/new", '[{"key":"old","path":"C:/old","execute":true}]'));
});

test("unreadable historical JSON is retained as 422, never turned into a fresh draft", async t => {
  const f = await fixture(t), broken = Buffer.from('{"incomplete":');
  await fs.writeFile(f.file, broken);
  const app = express();
  app.use(createLightweightLegacyReadRouter(f.reader, { project: async () => undefined, session: async () => undefined }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  for (const endpoint of [`workspace/projects/${f.id}`, `sessions/${f.id}`]) {
    const response: Response = await fetch(`http://127.0.0.1:${address.port}/${endpoint}`);
    const reply = await response.json();
    assert.equal(response.status, 422);
    assert.ok(reply.legacyStorage.limits.length > 0);
    assert.equal(reply.legacyStorage.storageReadOnly, true);
    assert.equal(reply.draft, undefined);
    assert.equal(reply.session, undefined);
  }
  assert.deepEqual(await fs.readFile(f.file), broken);
});

test("passive historical listing uses the saved index, normal identities win, and old source bytes are unchanged", async t => {
  const f = await fixture(t), indexRoot = await tempDirectory(t);
  await writeLegacyRootIndex(indexRoot, await buildLegacyRootIndex(f.reader), { historicalRoots: [f.root] });
  let normalRows: unknown[] = [];
  const app = express();
  app.use(createLightweightLegacyReadRouter(f.reader, { project: async () => null, session: async () => null,
    list: async () => ({ schemaVersion: "v4-workspace-sessions-v1", integrityScope: "revision_metadata_only", sessions: normalRows, issues: [] }) }, indexRoot));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/sessions`;
  const indexed = await fetch(url).then(reply => reply.json());
  assert.equal(indexed.sessions.length, 1); assert.equal(indexed.sessions[0].id, f.id);
  assert.equal(indexed.sessions[0].status, "terminal"); assert.equal(indexed.sessions[0].title, f.session.title);
  assert.equal(indexed.sessions[0].terminalKind, "technical_stop");
  assert.deepEqual(indexed.sessions[0].legacyIndexStorage, { rootKey: "copy", sessionId: f.id, revision: 0, wireSha256: legacySha256(f.bytes) });
  assert.equal(indexed.sessions[0].stageProtocolId, undefined, "the display directory does not resurrect an engine protocol identity");
  normalRows = [{ id: f.id, normalReaderMarker: "kept verbatim" }];
  const normal = await fetch(url).then(reply => reply.json());
  assert.deepEqual(normal.sessions, normalRows);
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});

test("duplicate historical identifiers never select the first root; normal science stays original without guessed provenance", async t => {
  const first = await fixture(t), second = await fixture(t);
  const reader = new LegacyTaskReader([{ key: "first", path: first.root }, { key: "second", path: second.root }]);
  let normalEnabled = false;
  const normal = { ...first.session, normalReaderMarker: "kept verbatim" }, app = express();
  app.use(createLightweightLegacyReadRouter(reader, {
    project: async () => normalEnabled ? { session: normal, runtime: { error: "Original runtime error" }, legacyStorage: { rootKey: "first" } } : null,
    session: async () => normalEnabled ? normal : null,
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  for (const endpoint of [`workspace/projects/${first.id}`, `sessions/${first.id}`]) {
    const response = await fetch(`${base}/${endpoint}`), body = await response.json();
    assert.equal(response.status, 409);
    assert.equal(body.code, "historical_source_ambiguous");
    assert.deepEqual(body.legacyStorageAmbiguity, { sessionId: first.id, rootKeys: ["first", "second"], storageReadOnly: true });
    assert.equal(body.legacyStorage, undefined); assert.equal(body.session, undefined);
  }
  normalEnabled = true;
  const response = await fetch(`${base}/workspace/projects/${first.id}`), body = await response.json();
  assert.equal(response.status, 200); assert.deepEqual(body.session, normal);
  assert.equal(body.legacyStorage, undefined);
  assert.deepEqual(body.legacyStorageAmbiguity, { sessionId: first.id, rootKeys: ["first", "second"], storageReadOnly: true });
  assert.match(body.runtime.error, /Original runtime error/); assert.equal(body.runtime.autoResearchEnabled, false);
  assert.deepEqual(await fetch(`${base}/sessions/${first.id}`).then(r => r.json()), normal);
  assert.deepEqual(await fs.readFile(first.file), first.bytes);
  assert.deepEqual(await fs.readFile(second.file), second.bytes);
});

test("an optional damaged index cannot replace a valid normal listing with an error", async t => {
  const f = await fixture(t), indexRoot = await tempDirectory(t), indexFile = path.join(indexRoot, "index.json");
  await fs.writeFile(indexFile, '{"truncated":');
  const normal = { schemaVersion: "original-list", sessions: [{ id: f.id, scientificOutcome: "original" }], issues: [{ message: "original issue" }] };
  let normalEnabled = true;
  const app = express();
  app.use(createLightweightLegacyReadRouter(f.reader, { project: async () => null, session: async () => null,
    list: async () => normalEnabled ? normal : null }, indexRoot));
  app.use((error: Error, _request: express.Request, response: express.Response, next: express.NextFunction) => { void next; response.status(500).json({ error: error.message }); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/sessions`;
  const response = await fetch(url), body = await response.json();
  assert.equal(response.status, 200); assert.deepEqual(body.sessions, normal.sessions);
  assert.equal(body.schemaVersion, normal.schemaVersion); assert.deepEqual(body.issues[0], normal.issues[0]);
  assert.match(body.issues[1].message, /optional historical index could not be read/);
  const good = await buildLegacyRootIndex(f.reader);
  for (const sessions of [[null], [{}], [{ ...good.sessions[0], summary: { ...good.sessions[0].summary, id: "foreign" } }],
    [{ ...good.sessions[0], display: { ...good.sessions[0].display, totalRequests: -1 } }]]) {
    const damaged = JSON.stringify({ ...good, sessions });
    await fs.writeFile(indexFile, damaged);
    const retained = await fetch(url), reply = await retained.json();
    assert.equal(retained.status, 200); assert.deepEqual(reply.sessions, normal.sessions);
    assert.match(reply.issues[1].message, /optional historical index could not be read/);
    assert.equal(await fs.readFile(indexFile, "utf8"), damaged);
  }
  await fs.writeFile(indexFile, '{"truncated":');
  normalEnabled = false;
  assert.equal((await fetch(url)).status, 500, "without a valid normal read the actual index error is retained");
  assert.equal(await fs.readFile(indexFile, "utf8"), '{"truncated":');
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});

test("auxiliary storage I/O cannot hide valid normal science, but no normal result retains the real I/O failure", async t => {
  const f = await fixture(t), reader = new LegacyTaskReader([{ key: "copy", path: f.root }], { beforeRead(_key, relative) {
    if (relative.endsWith("revision-0.json")) throw Object.assign(new Error("injected auxiliary EIO"), { code: "EIO" });
  } });
  let normalEnabled = true;
  const normal = { ...f.session, normalReaderMarker: "original science" }, app = express();
  app.use(createLightweightLegacyReadRouter(reader, { project: async () => normalEnabled ? { session: normal, runtime: { error: "Original runtime error" } } : null,
    session: async () => normalEnabled ? normal : null }));
  app.use((error: Error, _request: express.Request, response: express.Response, next: express.NextFunction) => { void next; response.status(500).json({ error: error.message }); });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const response = await fetch(`${base}/workspace/projects/${f.id}`), body = await response.json();
  assert.equal(response.status, 200); assert.deepEqual(body.session, normal);
  assert.equal(body.legacyStorage, undefined); assert.equal(body.legacyStorageLookupError.sessionId, f.id);
  assert.match(body.legacyStorageLookupError.error, /injected auxiliary EIO/);
  assert.match(body.runtime.error, /Original runtime error/); assert.equal(body.runtime.autoResearchEnabled, false);
  normalEnabled = false;
  for (const endpoint of [`workspace/projects/${f.id}`, `sessions/${f.id}`]) {
    const failed = await fetch(`${base}/${endpoint}`);
    assert.equal(failed.status, 500); assert.match((await failed.json()).error, /injected auxiliary EIO/);
  }
  assert.deepEqual(await fs.readFile(f.file), f.bytes);
});
