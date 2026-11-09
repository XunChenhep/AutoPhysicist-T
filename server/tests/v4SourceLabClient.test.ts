import assert from "node:assert/strict";
import test from "node:test";
import { createV4LabClient, retainV4Presentations, type V4LabPresentation } from "../../src/v4ControlLabClient.js";

const id = "v4-00000000-0000-4000-8000-000000000011";
test("source lab client never converts a failed POST into a replay, workflow command, or real source upload", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const api = createV4LabClient(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ error: "unknown outcome" }), { status: 503 });
  });
  await assert.rejects(api.createSource("success"), /unknown outcome/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/v4/source-lab/sessions");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { mode: "simulation", scenario: "success" });
  await assert.rejects(api.render(id, "source_formula_ledger", "render-1", false), /unknown outcome/);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `/api/v4/sessions/${id}/presentations/source_formula_ledger`);
  assert.deepEqual(JSON.parse(String(calls[1].init.body)), { requestId: "render-1", retry: false });
  assert.ok(calls.every(call => !call.url.endsWith("/commands")));
});

test("source presentation refresh is read-only and late snapshots do not erase a completed render", async () => {
  const done: V4LabPresentation = { attemptId: "attempt-1", stageId: "source_formula_ledger", status: "succeeded", warnings: [] };
  const pending: V4LabPresentation = { ...done, status: "pending" };
  assert.deepEqual(retainV4Presentations([done], [pending]), [done]);
  assert.deepEqual(retainV4Presentations([pending], [done]), [done]);
  assert.deepEqual(retainV4Presentations([done], []), [done]);
  const calls: RequestInit[] = [];
  const api = createV4LabClient(async (_url, init = {}) => { calls.push(init); return new Response(JSON.stringify([done])); });
  assert.deepEqual(await api.presentations(id, done.stageId), [done]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, undefined);
  assert.equal(api.presentationFileHref(id, done.stageId, done.attemptId, "pdf"), `/api/v4/sessions/${id}/presentations/source_formula_ledger/attempt-1/pdf`);
});
