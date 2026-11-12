import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import { LegacyBridge, LegacyBridgeError, freshLegacyLinkedConfig, type LegacyBridgeService } from "../../src/lightweight/legacy/bridge.js";
import { createLegacyRouter } from "../../src/lightweight/legacy/http.js";
import { LegacyTaskReader, legacyCanonical, legacySha256 } from "../../src/lightweight/legacy/taskReader.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { defaultControl } from "../../src/lightweight/control.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url)), WORK = path.join(REPO, ".codex-tmp", "m14-reader-20261004");
const NOW = "2026-10-04T00:00:00.000Z", ID = "v4-bridge-fixture";
async function fixture() {
  await fs.mkdir(WORK, { recursive: true });
  const root = await fs.mkdtemp(path.join(WORK, "bridge-")), oldRoot = path.join(root, "old-copy"), tasksRoot = path.join(root, "new-tasks");
  await fs.mkdir(path.join(oldRoot, "sessions", ID), { recursive: true }); await fs.mkdir(tasksRoot);
  const content = { text: "historical stage body" }, session = { id: ID, revision: 0, engine: "stored-v4", workflowVersion: "historical",
    error: "verbatim old error", totalRequests: 1, stages: { reference_intake: { status: "failed", reason: "verbatim reason" } },
    artifacts: [{ id: "reference_intake:reference_intake", stageId: "reference_intake", kind: "reference_intake", author: "historical author", content,
      sha256: legacySha256(legacyCanonical(content)) }], attempts: [{ stageId: "reference_intake", status: "rejected", response: "old raw response", preparedInput: { text: "old raw prompt" } }] };
  const wire = Buffer.from(JSON.stringify({ schemaVersion: "autophysicist-v4-session-revision-v1", sessionId: ID, revision: 0,
    previousSha256: null, payloadSha256: legacySha256(JSON.stringify(session)), session }));
  const file = path.join(oldRoot, "sessions", ID, "revision-0.json"); await fs.writeFile(file, wire);
  let views = 0, authors = 0;
  const service: LegacyBridgeService = { paths: { tasks: tasksRoot }, tasks: { now: () => NOW,
    async defaultAuthors() { authors++; return []; }, async view(taskId) { views++; const store = new FileRunStore(path.join(tasksRoot, taskId));
      return { task: { taskId }, engine: await store.readJson("run/state.json"), runConfig: await store.readJson("control.json") }; } } };
  const reader = new LegacyTaskReader([{ key: "copy", path: oldRoot }]), bridge = new LegacyBridge(reader, service);
  return { root, oldRoot, tasksRoot, file, wire, reader, service, bridge, counts: () => ({ views, authors }) };
}

test("M14 legacy bridge GETs preserve raw stored science, errors and prompts, strip Buffer and perform no writes; defaults are fresh", async () => {
  const h = await fixture(), roots = await h.bridge.roots();
  assert.deepEqual(roots.roots, [{ key: "copy", snapshotSha256: null }]);
  assert.deepEqual(roots.locations, [{ rootKey: "copy", sessionId: ID, revisions: [0] }]);
  const read = await h.bridge.read("copy", ID, "0");
  assert.equal(read.storageReadOnly, true); assert.equal(read.source.revision, 0);
  assert.deepEqual(read.originalErrors, ["verbatim old error"]);
  assert.equal((read.session?.attempts as { preparedInput: { text: string } }[])[0].preparedInput.text, "old raw prompt");
  assert.ok(!Object.hasOwn(read, "wireBytes"));
  assert.equal(read.legacyStorage.wireSha256, legacySha256(h.wire));
  const preview = await h.bridge.preview("copy", ID, "0", "reference_intake");
  assert.equal(preview.storageReadOnly, true); assert.deepEqual(preview.originalErrors, read.originalErrors);
  assert.equal(preview.preview.legacy?.wireSha256, read.source.wireSha256);
  assert.ok(preview.preview.inheritedStages[0].localNotes.some(note => note.text.includes("to be re-checked")));
  const defaults = defaultControl(NOW), run = freshLegacyLinkedConfig(NOW);
  assert.equal(run.auto, false); assert.equal(run.roundCap, defaults.roundCap); assert.equal(run.requestLimit, defaults.requestLimit);
  assert.equal(run.reviewerModelId, null); assert.equal(run.execution, null);
  assert.deepEqual(h.counts(), { views: 0, authors: 0 });
  assert.deepEqual(await fs.readFile(h.file), h.wire); assert.deepEqual(await fs.readdir(h.tasksRoot), []);
});

test("M14 legacy bridge creation pins the wire SHA, rejects override/unsafe input, creates only a new Auto-off task and reports a post-create view failure honestly", async () => {
  const h = await fixture(), input = { revision: 0, boundaryStageId: "reference_intake", sourceWireSha256: legacySha256(h.wire) };
  await assert.rejects(h.bridge.create("copy", ID, { ...input, sourceWireSha256: "0".repeat(64) }), (error: unknown) => error instanceof LegacyBridgeError && error.status === 409 && error.kind === "checkpoint_changed");
  for (const invalid of [{ ...input, modelId: "not-accepted" }, { ...input, revision: -1 }, { ...input, boundaryStageId: "final_report" }])
    await assert.rejects(h.bridge.create("copy", ID, invalid), (error: unknown) => error instanceof LegacyBridgeError && error.status === 400);
  await assert.rejects(h.bridge.read("unknown", ID), (error: unknown) => error instanceof LegacyBridgeError && error.status === 404);
  await assert.rejects(h.bridge.read("copy", "../escape"), (error: unknown) => error instanceof LegacyBridgeError && error.status === 400);
  assert.deepEqual(await fs.readdir(h.tasksRoot), []); assert.deepEqual(h.counts(), { views: 0, authors: 0 });
  const created = await h.bridge.create("copy", ID, input) as { task: { taskId: string }; runConfig: { auto: boolean }; engine: { machine: { kind: string } } };
  assert.equal(created.runConfig.auto, false); assert.equal(created.engine.machine.kind, "waiting_user");
  assert.deepEqual(h.counts(), { views: 1, authors: 1 });
  assert.equal(await new FileRunStore(path.join(h.tasksRoot, created.task.taskId)).exists("calls"), false);
  assert.deepEqual(await fs.readFile(h.file), h.wire);
  const brokenView = new LegacyBridge(h.reader, { ...h.service, tasks: { ...h.service.tasks, async view() { throw new Error("view unavailable"); } } });
  await assert.rejects(brokenView.create("copy", ID, input), (error: unknown) => error instanceof LegacyBridgeError && error.status === 500 && Boolean(error.createdTaskId));
  assert.equal((await fs.readdir(h.tasksRoot)).length, 2);
});

test("M14 legacy HTTP routes: GET no-store/raw facts, strict POST preview pin, typed I/O, and no historical mutation route", async t => {
  const h = await fixture(), app = express(); app.use(express.json()); app.use("/legacy", createLegacyRouter(h.bridge));
  const server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/legacy`, base = `${url}/copy/tasks/${ID}`;
  const roots = await fetch(`${url}/roots`); assert.equal(roots.status, 200); assert.equal(roots.headers.get("cache-control"), "no-store");
  const raw = await fetch(`${base}/revisions/0`); assert.equal(raw.status, 200); assert.ok(!JSON.stringify(await raw.json()).includes('"wireBytes"'));
  const preview = await (await fetch(`${base}/linked-runs/preview?revision=0&boundary=reference_intake`)).json() as { preview: { legacy: { wireSha256: string } } };
  const stale = await fetch(`${base}/linked-runs`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ revision: 0, boundaryStageId: "reference_intake", sourceWireSha256: "0".repeat(64) }) });
  assert.equal(stale.status, 409); assert.equal((await stale.json()).cause, "checkpoint_changed");
  const created = await fetch(`${base}/linked-runs`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ revision: 0, boundaryStageId: "reference_intake", sourceWireSha256: preview.preview.legacy.wireSha256 }) });
  assert.equal(created.status, 201);
  assert.equal((await fetch(base, { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" })).status, 404);
  const broken = new LegacyBridge(new LegacyTaskReader([{ key: "copy", path: h.oldRoot }], { beforeRead: () => { throw Object.assign(new Error("injected EIO"), { code: "EIO" }); } }), h.service);
  app.use("/broken", createLegacyRouter(broken));
  const io = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/broken/copy/tasks/${ID}`);
  assert.equal(io.status, 500); assert.equal((await io.json()).cause, "storage_io");
  assert.deepEqual(await fs.readFile(h.file), h.wire);
});
