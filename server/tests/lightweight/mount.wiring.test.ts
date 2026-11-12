// Production wiring of the source tools (M7; file-handoff section 26, part A decision D12): with the flag on,
// index.ts calls createLightweightFlow without a service executor, and mount.ts gives the service the source
// tools over the shared cache app-data/lightweight/cache. The other layers pass their own executor
// (options.service.tools: the route harness, the browser harness), so only this test reaches the lines of
// mount.ts that build it. It goes through the flow as index.ts wires it (legacyApp.flowFor) and checks
// behaviour, not fields: a user tool request runs list_files, python goes to program execution (M11a: without a
// configured or detected interpreter it is not started, and says why), and a search saved beforehand under
// <appData>/lightweight/cache answers a user search with no request sent.
// Offline: deny-network shim (a live request would fail, so a wrong cache root cannot pass); no model call.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { SourceCache } from "../../src/lightweight/tools/cache.js";
import { flowFor, legacyFixture } from "./helpers/legacyApp.js";
import { atomFeed } from "./helpers/sourceFixtures.js";

interface UserToolAnswer { ok: true; status?: number; value: { operation: { status: string; summary: string; files?: string[] } } }

test("production wiring: createLightweightFlow without an executor gives the service the source tools over <appData>/lightweight/cache (M7 D12)", async t => {
  const legacy = await legacyFixture(t);
  const flow = flowFor(legacy);
  t.after(() => flow.dispose());
  const created = await flow.service.create({});
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  const userTool = async (tool: string, params: Record<string, unknown>) => {
    const answer = await flow.service.userTool(taskId, { tool, params });
    assert.ok(answer.ok, JSON.stringify(answer));
    return (answer as UserToolAnswer).value.operation;
  };
  // The executor carries out the six source tools and, from M11a, python (program execution; without an interpreter configured
  // for the task or detected by the settings, a run is not started and the result says why: never a pause) ...
  const python = await userTool("python", { entrypoint: "working/main.py" });
  assert.equal(python.status, "failed");
  assert.match(python.summary, /^Not started: .*no Python interpreter is configured for this task and none was detected/);
  // ... and runs them: list_files is executed, not only recorded.
  const listing = await userTool("list_files", {});
  assert.equal(listing.status, "completed", listing.summary);
  assert.match(listing.summary, /in the task directory\. Listing is not reading\./);
  // The shared cache is <appData>/lightweight/cache: a search saved there by an earlier task is reused, no request is sent.
  const cache = new SourceCache(path.join(legacy.appData, "lightweight", "cache"));
  const request = { provider: "arxiv", query: "all:wiring", maxResults: 10, transport: "live" };
  const saved = await cache.write({ kind: "search", key: SourceCache.key("search", request), request, obtainedAt: "2026-09-26T00:00:00.000Z", taskId: "lw-earlier-task",
    opId: "call-00000000-0000-4000-8000-000000000001-op-01", transport: "live", response: { url: "https://export.arxiv.org/api/query", httpStatus: 200 } },
  [{ role: "response", bytes: Buffer.from(atomFeed([{ id: "2401.00001", title: "Synthetic wiring record", summary: "abstract" }])) }]);
  assert.equal(saved, null, "the fixture entry is saved");
  const search = await userTool("search", { query: "all:wiring" });
  assert.equal(search.status, "completed", search.summary);
  assert.match(search.summary, /Reused saved result \(obtained 2026-09-26T00:00:00\.000Z, task lw-earlier-task\); no request was sent\./);
});
