// Neutral HTTP/service wiring only; model transport is the existing injected fake fetch.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { RESCUE_POLICY, RESCUE_POLICY_PATH } from "../../src/lightweight/technicalRescueRecords.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { snapshotTree } from "./helpers/taskFixture.js";
import { deferred } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { toolRoundPaths } from "../../src/lightweight/toolRounds.js";

test("new service tasks freeze bounded rescue policy without an API call or new operating setting", async t => {
  const h = await startHarness(t);
  const made = await h.call("POST", `${LW}/tasks`, { modelId: "route-model" });
  assert.equal(made.status, 201);
  const id = made.body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", id);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, RESCUE_POLICY_PATH), "utf8")), RESCUE_POLICY);
  assert.equal(h.fetch.count, 0);
  assert.equal(made.body.engine.control.auto, false);
  const before = await snapshotTree(root);
  assert.equal((await h.call("GET", `${LW}/tasks/${id}`)).status, 200);
  assert.deepEqual(await snapshotTree(root), before, "reading does not rewrite policy, task or artifacts");
});

test("reading an existing task never installs a rescue policy retrospectively", async t => {
  const h = await startHarness(t);
  const root = await LightweightEngine.createTask(path.join(h.appData, "lightweight", "tasks"));
  const id = path.basename(root), before = await snapshotTree(root);
  const response = await h.call("GET", `${LW}/tasks/${id}`);
  assert.equal(response.status, 200);
  await assert.rejects(fs.readFile(path.join(root, RESCUE_POLICY_PATH)), { code: "ENOENT" });
  assert.deepEqual(await snapshotTree(root), before);
  assert.equal(h.fetch.count, 0);
});

test("new linked service task gets its own policy while origin bytes and calls stay unchanged", async t => {
  const h = await startHarness(t);
  const made = await h.call("POST", `${LW}/tasks`, { modelId: "route-model" });
  const id = made.body.task.taskId as string;
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "1" })).status, 202);
  await h.service.idle();
  const root = path.join(h.appData, "lightweight", "tasks", id), before = await snapshotTree(root), calls = h.fetch.count;
  const linked = await h.call("POST", `${LW}/tasks/${id}/linked-runs`, { boundaryStageId: "reference_intake" });
  assert.equal(linked.status, 201, JSON.stringify(linked.body));
  const child = linked.body.task.taskId as string;
  assert.notEqual(child, id);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(h.appData, "lightweight", "tasks", child, RESCUE_POLICY_PATH), "utf8")), RESCUE_POLICY);
  assert.equal(h.fetch.count, calls, "link creation never calls a provider");
  assert.deepEqual(await snapshotTree(root), before, "origin is read-only");
});

test("a live rescue reuses the existing timer and Stop projection while preserving the scientific call pointer", async t => {
  const held = deferred<void>();
  t.after(() => held.resolve());
  let id = "", paused = false;
  const tools = new ScriptedTools(async operation => {
    if (!paused && operation.position === 1) { paused = true; await h.service.pause(id); }
    return { outcome: "completed", summary: "Neutral service fixture.", output: "saved neutral result\n" };
  });
  const h = await startHarness(t, { tools, engine: { stopGraceMs: 20 } });
  h.fetch.script = (text, n) => text.includes("Technical record recovery only.")
    ? { content: '{"action":"rebuild_tool_round_from_saved_answer"}', wait: held.promise }
    : { content: n === 1 ? toolBlock([{ tool: "list_files" }, { tool: "list_files" }]) : "# Neutral delivery\n" };
  const made = await h.call("POST", `${LW}/tasks`, { modelId: "route-model" });
  id = made.body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "1" });
  await h.service.idle();
  const root = path.join(h.appData, "lightweight", "tasks", id);
  const state = JSON.parse(await fs.readFile(path.join(root, "run/state.json"), "utf8"));
  const originalCall = state.openCall.callId as string;
  await fs.writeFile(path.join(root, toolRoundPaths(originalCall).round), "{broken derived service record");
  await h.call("POST", `${LW}/tasks/${id}/resume`, {});
  for (let i = 0; h.fetch.count < 2; i++) {
    if (i > 1000) throw new Error("The auxiliary call did not start.");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const active = (await h.call("GET", `${LW}/tasks/${id}`)).body;
  assert.equal(active.engine.openCall.callId, originalCall);
  assert.notEqual(active.openCall.callId, originalCall);
  assert.equal(active.openCall.timer.running, true);
  assert.equal(active.stageTiming.running, true);
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/cancel`, {})).status, 200);
  held.resolve();
  await h.service.idle();
  const stopped = (await h.call("GET", `${LW}/tasks/${id}`)).body;
  assert.equal(stopped.engine.machine.kind, "waiting_user");
  assert.equal(stopped.engine.machine.reason, "user_stopped");
  assert.equal(stopped.engine.control.auto, false);
  assert.equal(tools.count, 1, "the second tool was never dispatched");
  assert.equal(h.fetch.count, 2, "the source and one auxiliary request only");
});

test("new-policy HTTP resume restores missing derived text and delivers through existing controls without replay", async t => {
  let id = "", paused = false;
  const tools = new ScriptedTools(async operation => {
    if (!paused && operation.position === 1) { paused = true; await h.service.pause(id); }
    return { outcome: "completed", summary: "Neutral service recovery result.", output: "neutral saved output\n" };
  });
  const h = await startHarness(t, { tools });
  let authorCalls = 0;
  h.fetch.script = text => text.includes("Technical record recovery only.")
    ? { content: '{"action":"rebuild_tool_round_from_saved_answer"}' }
    : { content: ++authorCalls === 1 ? toolBlock([{ tool: "list_files" }, { tool: "list_files" }], "Neutral retained outside text.\n") : "# Neutral delivery\n" };
  const made = await h.call("POST", `${LW}/tasks`, { modelId: "route-model" });
  id = made.body.task.taskId as string;
  const root = path.join(h.appData, "lightweight", "tasks", id);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root, RESCUE_POLICY_PATH), "utf8")), { schemaVersion: 3, maxAttempts: 3 });
  await h.call("POST", `${LW}/tasks/${id}/messages`, { content: "1" });
  await h.service.idle();
  const state = JSON.parse(await fs.readFile(path.join(root, "run/state.json"), "utf8"));
  const blocked = state.openCall.callId as string;
  const answerPath = path.join(root, `calls/${blocked}/answer.txt`), opPath = path.join(root, toolRoundPaths(blocked).op(1));
  const answer = await fs.readFile(answerPath), operation = await fs.readFile(opPath);
  const outsidePath = path.join(root, toolRoundPaths(blocked).outside), originalOutside = await fs.readFile(outsidePath);
  await fs.unlink(outsidePath);
  assert.equal((await h.call("POST", `${LW}/tasks/${id}/resume`, {})).status, 202);
  await h.service.idle();
  const view = (await h.call("GET", `${LW}/tasks/${id}`)).body;
  assert.deepEqual(view.engine.position.delivered, ["reference_intake"]);
  assert.equal(view.engine.control.auto, false);
  assert.equal(h.fetch.count, 3, "one source answer, one technical action and one author delivery");
  assert.equal(tools.count, 2);
  assert.deepEqual(await fs.readFile(answerPath), answer);
  assert.deepEqual(await fs.readFile(opPath), operation);
  assert.deepEqual(await fs.readFile(outsidePath), originalOutside);
});
