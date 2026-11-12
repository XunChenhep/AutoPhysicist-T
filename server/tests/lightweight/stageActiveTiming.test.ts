import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import { readStageActiveTiming } from "../../src/lightweight/stageTiming.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import type { CallMeta } from "../../src/lightweight/types.js";
import { LW, startHarness } from "./helpers/lightweightHttp.js";
import { deferred, waitFor } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";

const iso = (seconds: number) => new Date(Date.UTC(2026, 8, 1) + seconds * 1_000).toISOString();
const id = (n: number) => `call-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const stage = "literature_survey";
function call(n: number, from: number, to?: number, extras: Partial<CallMeta> = {}): CallMeta {
  return { schemaVersion: 1, callId: id(n), stageId: stage, channel: "api", model: { id: "offline" }, author: { kind: "api", declared: false }, requestShape: "full", preparedAt: iso(from - 1),
    status: to === undefined ? "sent" : "received", history: [{ status: "prepared", at: iso(from - 1) }, { status: "sent", at: iso(from) }],
    definitionVersion: "test", definitionContentSha256: "a".repeat(64), releaseFingerprint: "b".repeat(64),
    ...(to === undefined ? {} : { endedAt: iso(to) }), ...extras };
}
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-stage-time-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return new FileRunStore(root);
}
async function putCall(store: FileRunStore, meta: CallMeta) { await store.writeJson(callPaths(meta.callId).meta, meta); }
async function putOp(store: FileRunStore, n: number, position: number, from: number, to?: number) {
  await store.writeJson(toolRoundPaths(id(n)).op(position), { schemaVersion: 1, callId: id(n), opId: `${id(n)}-op-${String(position).padStart(2, "0")}`,
    stageId: stage, position, tool: "read_file", params: {}, status: to === undefined ? "running" : "result_saved",
    history: [{ status: "prepared", at: iso(from - 1) }, { status: "running", at: iso(from) }],
    ...(to === undefined ? {} : { endedAt: iso(to), result: { outcome: "ok", summary: "offline" } }) });
}

test("stage active time accumulates separate paper/part calls and tool rounds, excludes waits and other stages, and reads without writes", async t => {
  const store = await fixture(t);
  await putCall(store, call(1, 10, 20));
  await putOp(store, 1, 1, 20, 25);
  await putCall(store, call(2, 50, 70));
  await putOp(store, 2, 1, 70, 75);
  await putCall(store, call(3, 80, 120, { stageId: "idea_generation" }));
  await putCall(store, call(4, 130, 200, { channel: "manual" }));
  await putCall(store, call(5, 210, 230, { notSent: true }));
  await store.writeJson("run/executions/not-an-extra-duration/record.json", { launchedAt: iso(20), endedAt: iso(25) });
  const writes: string[] = [];
  const readonly = new FileRunStore(store.root, { beforeWrite: relative => { writes.push(relative); throw new Error("pure read only"); } });
  const result = await readStageActiveTiming(readonly, stage, iso(300));
  assert.equal(result.knownMs, 40_000);
  assert.equal(result.unmeasured, 0);
  assert.equal(result.running, false);
  assert.deepEqual(writes, []);
  assert.deepEqual(await readStageActiveTiming(readonly, stage, iso(3_000)), { ...result, at: iso(3_000) }, "waiting is not accumulated");
});

test("overlap is a wall-time union, and redo history remains accumulated without execution-record double counting", async t => {
  const store = await fixture(t);
  await putCall(store, call(1, 10, 40));
  await putOp(store, 1, 1, 30, 50);
  await putOp(store, 1, 2, 35, 45);
  // Redo keeps the original calls; the display must not filter them out or refund their time.
  await putCall(store, call(2, 100, 110));
  await store.writeJson("run/redo-history.json", { stageId: stage, replacedCalls: [id(1)] });
  const result = await readStageActiveTiming(store, stage, iso(200));
  assert.equal(result.knownMs, 50_000);
  assert.equal(result.unmeasured, 0);
});

test("tool positions above 99 are counted; noncanonical or unreadable JSON record positions remain unknown", async t => {
  const store = await fixture(t);
  await putCall(store, call(1, 0, 5));
  await putOp(store, 1, 100, 5, 8);
  await putOp(store, 1, 101, 8, 13);
  const valid = await readStageActiveTiming(store, stage, iso(30));
  assert.equal(valid.knownMs, 13_000);
  assert.equal(valid.unmeasured, 0);
  const directory = `${toolRoundPaths(id(1)).dir}/ops`;
  for (const name of ["001.json", "3.json", "00.json", "unreadable-position.json"])
    await store.writeJson(`${directory}/${name}`, { schemaVersion: 1, status: "running" });
  const partial = await readStageActiveTiming(store, stage, iso(30));
  assert.equal(partial.knownMs, 13_000);
  assert.equal(partial.unmeasured, 4);
  assert.ok(partial.reasons.every(reason => /position is not readable/.test(reason)));
});

test("only actual current-process ownership permits a live tail; refresh restores saved completions and restart gaps stay unknown", async t => {
  const store = await fixture(t);
  await putCall(store, call(1, 10, 20));
  await putCall(store, call(2, 30));
  await store.writeJson(`service/timers/${id(2)}.json`, { startedAt: iso(30), endedAt: iso(500), ended: "process_stopped" });
  const running = await readStageActiveTiming(store, stage, iso(40), { isCallRunning: key => key === id(2) });
  assert.equal(running.knownMs, 20_000);
  assert.equal(running.running, true);
  assert.equal(running.unmeasured, 0);
  const restarted = await readStageActiveTiming(store, stage, iso(600));
  assert.equal(restarted.knownMs, 10_000, "the startup-scan timestamp is not the actual end");
  assert.equal(restarted.running, false);
  assert.equal(restarted.unmeasured, 1);
  assert.match(restarted.reasons[0], /unknown/);
  await putCall(store, call(2, 30, 45, { status: "unknown" }));
  assert.equal((await readStageActiveTiming(store, stage, iso(600))).knownMs, 25_000, "an actual end observed before a restart is retained");
});

test("live model tools accumulate without new persistent clocks, and historical or reconciled tools are explicitly unknown", async t => {
  const store = await fixture(t);
  await putCall(store, call(1, 10, 20));
  await putOp(store, 1, 1, 20);
  const live = await readStageActiveTiming(store, stage, iso(25), { toolCallId: id(1) });
  assert.equal(live.knownMs, 15_000);
  assert.equal(live.running, true);
  const restarted = await readStageActiveTiming(store, stage, iso(100));
  assert.equal(restarted.knownMs, 10_000);
  assert.equal(restarted.unmeasured, 1);
  assert.equal(restarted.running, false);
  const op = await store.readJson<Record<string, unknown>>(toolRoundPaths(id(1)).op(1));
  await store.writeJson(toolRoundPaths(id(1)).op(1), { ...op, status: "result_saved", result: { outcome: "interrupted", summary: "reconciled at startup" } });
  assert.equal((await readStageActiveTiming(store, stage, iso(100))).unmeasured, 1, "reconciliation is not a measured end");
});

test("missing/corrupt records, identity mismatch and clock reversal are reported without inventing a duration", async t => {
  const store = await fixture(t);
  await putCall(store, call(1, 30, 20));
  await putCall(store, call(2, 40, 50));
  await store.writeJson(callPaths(id(3)).meta, { schemaVersion: 1, callId: id(3), stageId: stage });
  await store.writeText(callPaths(id(4)).request, "Offline orphaned request: meta.json is absent.\n");
  await putOp(store, 2, 1, 50, 60);
  const op = await store.readJson<Record<string, unknown>>(toolRoundPaths(id(2)).op(1));
  await store.writeJson(toolRoundPaths(id(2)).op(1), { ...op, opId: "wrong-identity" });
  const result = await readStageActiveTiming(store, stage, iso(100));
  assert.equal(result.knownMs, 10_000);
  assert.equal(result.unmeasured, 4);
  assert.ok(result.reasons.some(reason => reason.includes(id(4)) && /missing/.test(reason)), "a valid call directory without meta.json is not silently omitted");
  assert.equal(result.running, false);
  assert.equal((await readStageActiveTiming(store, null, iso(100))).knownMs, 0);
});

test("the actual task view keeps the delivered stage's total during its wait, switches on advance, and retains redo time across restart", async t => {
  let seconds = 0;
  const clock = () => new Date(iso(seconds));
  const h = await startHarness(t, { clock, engine: { clock } });
  h.fetch.script = (_request, number) => { seconds += [5, 7, 11][number - 1] ?? 1; return { content: `Offline stage delivery ${number}.` }; };
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const first = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(first.engine.position.stageId, "source_resolution_digest");
  assert.equal(first.stageTiming.stageId, "reference_intake");
  assert.equal(first.stageTiming.knownMs, 5_000);
  seconds += 1_000;
  assert.equal((await h.call("GET", `${LW}/tasks/${taskId}`)).body.stageTiming.knownMs, 5_000);
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const second = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(second.stageTiming.stageId, "source_resolution_digest");
  assert.equal(second.stageTiming.knownMs, 7_000);
  const delivered = second.deliveries.at(-1);
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/messages`, { content: "2", chairAiModelId: "route-model",
    expectedDelivery: { stageId: delivered.stageId, deliveredAt: delivered.deliveredAt } })).status, 202);
  await h.service.idle(taskId);
  const redone = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(redone.stageTiming.knownMs, 18_000);
  assert.equal(redone.usage.calls.sent, 3, "the same records remain in the task budget");
  await h.call("POST", `${LW}/tasks/${taskId}/pause`, {});
  const paused = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(paused.engine.machine.reason, "user_paused");
  assert.equal(paused.stageTiming.stageId, "source_resolution_digest", "pausing at a boundary does not discard the delivered stage's total");
  assert.equal(paused.stageTiming.knownMs, 18_000);
  await h.close();
  seconds += 86_400;
  const restarted = await startHarness(t, { appData: h.appData, clock, engine: { clock } });
  const restored = (await restarted.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(restored.stageTiming.knownMs, 18_000);
  assert.equal(restored.stageTiming.unmeasured, 0);
  assert.equal(restored.stageTiming.running, false);
  assert.equal(restarted.fetch.count, 0, "reading the restored total starts no model call");
});

test("the actual view recognizes an engine-owned live tool, not merely a stored tools machine state", async t => {
  let seconds = 0;
  const clock = () => new Date(iso(seconds)), entered = deferred<void>(), release = deferred<void>();
  t.after(() => release.resolve());
  const tools = new ScriptedTools(async () => { entered.resolve(); await release.promise; return { outcome: "completed", summary: "offline tool" }; });
  const h = await startHarness(t, { clock, engine: { clock }, tools });
  h.fetch.script = (_request, number) => { seconds += 5; return { content: number === 1 ? toolBlock([{ tool: "list_files", path: "." }]) : "Offline delivery." }; };
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await entered.promise;
  seconds += 5;
  const during = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(during.engine.machine.activity, "tools");
  assert.equal(during.stageTiming.knownMs, 10_000);
  assert.equal(during.stageTiming.running, true);
  assert.equal(during.stageTiming.unmeasured, 0);
  await h.call("POST", `${LW}/tasks/${taskId}/pause`, {});
  seconds += 5;
  const pausing = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(pausing.engine.machine.reason, "user_paused");
  assert.equal(pausing.stageTiming.stageId, "reference_intake");
  assert.equal(pausing.stageTiming.knownMs, 15_000, "a pause's display mask does not discard the still-owned live tool span");
  assert.equal(pausing.stageTiming.running, true);
  assert.equal(pausing.stageTiming.unmeasured, 0);
  release.resolve();
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 1, "the existing pause still prevents a new model request");
  assert.equal((await h.call("POST", `${LW}/tasks/${taskId}/resume`, {})).status, 202);
  await waitFor(() => h.fetch.count === 2);
  await h.service.idle(taskId);
  const ended = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.equal(ended.stageTiming.knownMs, 20_000);
  assert.equal(ended.stageTiming.running, false);
  assert.equal(ended.stageTiming.unmeasured, 0);
});
