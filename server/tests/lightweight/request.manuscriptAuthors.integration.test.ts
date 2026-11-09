// SYNTHETIC / NOT RESEARCH. Real local author-save routes, injected provider/compiler, no external API.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { composeRequest, type RequestContext } from "../../src/lightweight/request.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { initialRunState } from "../../src/lightweight/state.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";

test("saved web author data reaches raw-TeX draft/review requests per task, while defaults and old versions stay unchanged", async t => {
  const h = await startHarness(t, { readDefaultAuthors: async () => [], saveDefaultAuthors: async () => {} });
  const taskId = (await h.call("POST", `${LW}/tasks`, { title: "Synthetic author bridge" })).body.task.taskId as string;
  const otherId = (await h.call("POST", `${LW}/tasks`, { title: "Synthetic unrelated task" })).body.task.taskId as string;
  const author = { id: "synthetic-web-user", name: "Synthetic Configured Person", affiliation: "Synthetic A & B Institute",
    address: "Synthetic Address", email: "synthetic@example.invalid", orcid: "", fund: "Synthetic Only" };
  assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/authors`, { authors: [author] })).status, 200);
  const store = new FileRunStore(path.join(h.appData, "lightweight", "tasks", taskId));
  const first = await store.readBytes("service/authors/authors-0001.json"), saved = await store.readBytes("service/authors/authors-0002.json");
  for (const stageId of ["manuscript_draft", "manuscript_review"] as const) {
    const state = { ...initialRunState("2026-10-31T00:00:00.000Z"), position: { stageId, inherited: [], delivered: [] } };
    const context: RequestContext = { plan: { purpose: "stage" }, offeredTools: [], withheld: { reason: "rounds_exhausted" },
      roundsUsed: 0, roundCap: 8, toolRounds: [], answerSoFar: [], continuation: null,
      materialOverrides: { [stageId]: { level2: [], level3: [] } } };
    const result = await composeRequest(store, state, "call-00000000-0000-4000-8000-000000000305", "synthetic-author-test", context);
    assert.ok(result.text.includes(author.name)); assert.ok(result.text.includes(author.affiliation));
    assert.match(result.text, /Markdown or raw TeX/);
    const entry = result.inventory.entries.find(item => item.path === "service/authors/authors-0002.json");
    assert.equal(entry?.delivery, "partial"); assert.equal(entry?.sha256, sha256(saved));
  }
  assert.deepEqual(await store.readBytes("service/authors/authors-0001.json"), first);
  assert.deepEqual(await store.readBytes("service/authors/authors-0002.json"), saved);
  const other = (await h.call("GET", `${LW}/tasks/${otherId}/authors`)).body.snapshot;
  assert.deepEqual(other.authors, []); assert.equal(h.fetch.count, 0);
});
