// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). M5: every GET
// is a pure read (implementation plan M5; charter 9.3). 1000 page polls across all read routes make no
// model call, no compile and no write: every entry of the lightweight data root keeps its bytes, time and
// file id (snapshotTree), and nothing starts. The quick layer runs the same check with 100 polls
// (routes.polls.test.ts) over the same route table (quietReadRoutes; M10a review, batch 4: this table lacked
// the M6 reads and the M10a linked-run preview and ZIP export).
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { LW, quietReadRoutes, startHarness } from "../helpers/lightweightHttp.js";
import { snapshotChanges, snapshotTree } from "../helpers/taskFixture.js";

test("FP-P04 1000 GET polls make zero calls and no writes; the task tree is unchanged", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model", source: { reference: "Synthetic source reference" } })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "source_resolution_digest" });
  await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: true });
  await h.service.idle();
  const view = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake", "source_resolution_digest"]);
  const callId = (await h.call("GET", `${LW}/tasks/${taskId}/stages/reference_intake`)).body.delivery.callIds[0] as string;
  const file = view.files[0].path as string;
  const attempt = view.deliveries[0].pdf.current.attemptId as string;
  const lightweightRoot = path.join(h.appData, "lightweight");
  const before = await snapshotTree(lightweightRoot);
  const calls = h.fetch.count, compiles = h.compiler.inputs.length;
  const reads = quietReadRoutes(taskId, { callId, file, attempt });
  for (let index = 0; index < 1000; index++) {
    const answer = await h.call("GET", reads[index % reads.length]);
    assert.equal(answer.status, 200, reads[index % reads.length]);
  }
  await h.service.idle();
  assert.equal(h.fetch.count, calls, "no model call");
  assert.equal(h.compiler.inputs.length, compiles, "no compile");
  assert.deepEqual(snapshotChanges(before, await snapshotTree(lightweightRoot)), [], "no entry of the lightweight data root was written, replaced or added");
  assert.equal(h.service.runner.active(taskId), false, "nothing started");
});
