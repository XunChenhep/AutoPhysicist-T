// SYNTHETIC / NOT RESEARCH. Real local HTTP/service export, no model or research run.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { appendRegistryLines, registrationOf } from "../../src/lightweight/provenance.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { callIdsOnDisk, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

test("M138 reproduction GET returns a bounded ZIP with its real digest without mutating or advancing the task (SYNTHETIC)", async t => {
  const h = await startHarness(t), created = await h.call("POST", `${LW}/tasks`, {});
  assert.equal(created.status, 201);
  const taskId = created.body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", taskId), store = new FileRunStore(root);
  const material = Buffer.from("SYNTHETIC M138 HTTP material - NOT RESEARCH\n2\n");
  await store.writeText("working/input.txt", material.toString("utf8"));
  await appendRegistryLines(store, [registrationOf({ path: "working/input.txt", origin: "user_provided", requestedBy: "user", bytes: material }, "2026-10-16T00:00:00.000Z")]);
  const before = await snapshotTree(root), calls = await callIdsOnDisk(root);
  const response = await h.call("GET", `${LW}/tasks/${taskId}/reproduction.zip`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /application\/zip/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-disposition")!, /attachment; filename="reproduction-materials.zip"/);
  assert.equal(response.raw.readUInt32LE(0), 0x04034b50);
  assert.equal(response.headers.get("x-reproduction-package-sha256"), createHash("sha256").update(response.raw).digest("hex"));
  assert.ok(response.raw.includes(material));
  assert.ok(response.raw.includes(Buffer.from("not a scientific rerun")));
  const second = await h.call("GET", `${LW}/tasks/${taskId}/reproduction.zip`);
  assert.deepEqual(second.raw, response.raw, "stable metadata produces the same archive");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
  assert.deepEqual(await callIdsOnDisk(root), calls);
  assert.equal(h.fetch.count, 0); assert.equal(h.compiler.inputs.length, 0);
});

test("M138 active task export is a read-only refusal, not an implicit pause, retry or repair (SYNTHETIC)", async t => {
  const h = await startHarness(t), created = await h.call("POST", `${LW}/tasks`, {});
  const taskId = created.body.task.taskId as string, root = path.join(h.appData, "lightweight", "tasks", taskId), store = new FileRunStore(root);
  const state = await store.readState();
  await store.writeState({ ...state, machine: { kind: "executing", activity: "tools" } });
  const before = await snapshotTree(root);
  const response = await h.call("GET", `${LW}/tasks/${taskId}/reproduction.zip`);
  assert.equal(response.status, 409); assert.match(response.body.error, /active|stable saved boundary/i);
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), []);
  assert.equal(h.fetch.count, 0); assert.equal(h.compiler.inputs.length, 0);
});
