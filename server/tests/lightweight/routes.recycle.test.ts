import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import test from "node:test";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { deferred } from "./helpers/scriptedProvider.js";

const recyclePath = (id: string) => `${LW}/tasks/${id}?disposition=recycle`;

test("recycle preserves data on a Windows refusal and can be retried after the cause clears", async t => {
  let available = false;
  const h = await startHarness(t, { recycleDirectory: async root => {
    if (!available) throw new Error("Recycle Bin unavailable");
    await rename(root, `${root}.recycled`);
  } });
  const { body: created } = await h.call("POST", `${LW}/tasks`, { title: "Recoverable project" });
  const id = created.task.taskId;
  const root = h.service.tasks.root(id);
  const refused = await h.call("DELETE", recyclePath(id));
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Recycle Bin unavailable/);
  assert.equal((await h.call("GET", `${LW}/tasks/${id}`)).body.task.archived, false);
  available = true;
  assert.deepEqual((await h.call("DELETE", recyclePath(id))).body, { recycled: true });
  assert.equal((await h.call("DELETE", recyclePath(id))).status, 404);
  await rename(`${root}.recycled`, root);
  assert.equal((await h.call("GET", `${LW}/tasks/${id}`)).body.task.title, "Recoverable project");
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/advance`, {})).status, 202);
  await h.service.idle(id);
  assert.equal((await h.call("GET", `${LW}/tasks/${id}`)).body.engine.machine.activity, "awaiting_manual");
});

test("writes and duplicate recycle requests are refused while Windows is moving a task", async t => {
  const entered = deferred<void>();
  const proceed = deferred<void>();
  const h = await startHarness(t, { recycleDirectory: async root => {
    entered.resolve();
    await proceed.promise;
    await rename(root, `${root}.recycled`);
  } });
  const { body: created } = await h.call("POST", `${LW}/tasks`, {});
  const id = created.task.taskId;
  const deleting = h.call("DELETE", recyclePath(id));
  try {
    await entered.promise;
    assert.equal((await h.call("PATCH", `${LW}/tasks/${id}`, { title: "Race" })).status, 409);
    assert.equal((await h.call("DELETE", recyclePath(id))).status, 409);
    const oldBatch = await h.call("DELETE", `${LW}/tasks`, { taskIds: [id] });
    assert.deepEqual(oldBatch.body.notArchived, [id]);
  } finally { proceed.resolve(); }
  assert.deepEqual((await deleting).body, { recycled: true });
});
