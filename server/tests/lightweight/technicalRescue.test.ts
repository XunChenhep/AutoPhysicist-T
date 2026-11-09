// Neutral, isolated integration cases: actual Engine dispatch and original tool checkpoint recovery.
// No production provider, shell command, scientific answer or source patch is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { NO_DECLARED_PRICES, readUsage } from "../../src/lightweight/budget.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { readStageActiveTiming } from "../../src/lightweight/stageTiming.js";
import { rescueDecision } from "../../src/lightweight/technicalRescue.js";
import { readRescueAttempts, rescueAttemptPaths, RESCUE_POLICY_PATH } from "../../src/lightweight/technicalRescueRecords.js";
import { toolRoundPaths, type ToolOpRecord, type ToolRoundRecord } from "../../src/lightweight/toolRounds.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { classifyHttpFailure } from "../../src/lightweight/transport.js";
import { ProviderFailure } from "../../src/lightweight/types.js";
import type { CallMeta, ProviderAnswer, ProviderRequest } from "../../src/lightweight/types.js";
import { deferred, ScriptedProvider, waitFor } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, copyTask, exists, isPause, newTask, readBytes, readDelivery, readJson, readMeta, readState, readText, restart } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const REBUILD = JSON.stringify({ action: "rebuild_tool_round_from_saved_answer" });
const BAD_JSON = "{ neutral damaged derived checkpoint\n";
const AUTHOR_BODY = "# Neutral author delivery\nA synthetic fixture only.\n";
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const answer = (text: string): ProviderAnswer => ({ text, finishReason: "stop", usage: { inputTokens: 2, outputTokens: 1 } });
type RescueScript = (request: ProviderRequest, meta: CallMeta) => ProviderAnswer | Promise<ProviderAnswer>;

test("action parsing tolerates only outer whitespace, BOM and one whole JSON fence", () => {
  for (const text of [REBUILD, ` \t\n${REBUILD}\r\n`, `\uFEFF ${REBUILD}\n`, `\uFEFF\n\`\`\`json\n${REBUILD}\n\`\`\`\n`])
    assert.equal(rescueDecision(text), "rebuild_tool_round_from_saved_answer");
  assert.equal(rescueDecision("```json\r\n{\"action\":\"stop\"}\r\n```"), "stop");
  for (const text of [
    `Explanation\n${REBUILD}`, `${REBUILD}\nExplanation`,
    "{\"action\":\"stop\",\"path\":\"sources/forbidden.txt\"}",
    "{\"action\":{\"action\":\"stop\"}}", "[ {\"action\":\"stop\"} ]",
    "```json\n```json\n{\"action\":\"stop\"}\n```\n```",
    "```javascript\n{\"action\":\"stop\"}\n```", `${REBUILD}\n${REBUILD}`,
  ]) assert.equal(rescueDecision(text), null, text);
});

/** A real between-tools pause leaves op01 saved and op02 untouched; no test hook fabricates Engine state. */
async function fixture(t: TestContext, rescue: RescueScript = () => answer(REBUILD), enabled = true, options: EngineOptions = {}, pausePosition = 1, policyVersion: 1 | 2 = 1) {
  const backoffReleased = deferred<void>();
  let backoffArmed = false, backoffHeld = false;
  // A failed assertion must release the neutral fixture before its temporary tree is removed.
  t.after(() => backoffReleased.resolve());
  const { root } = await newTask(t, { technicalRescue: enabled });
  // The original suite remains a compatibility suite for saved schema-1 policies and journals.
  if (enabled) await fs.writeFile(path.join(root, RESCUE_POLICY_PATH), JSON.stringify({ schemaVersion: policyVersion, maxAttempts: 3 }));
  const holder: { engine?: LightweightEngine } = {};
  const pausedCalls = new Set<string>();
  const rescueCalls: string[] = [];
  let authorCalls = 0;
  const provider = new ScriptedProvider(async request => {
    const meta = await readMeta(root, request.callId);
    if (meta.technicalRescue) {
      rescueCalls.push(request.callId);
      return rescue(request, meta);
    }
    authorCalls++;
    return answer(authorCalls % 2 === 1
      ? toolBlock([{ tool: "list_files" }, { tool: "read_file", path: "sources/neutral.txt" },
        ...(pausePosition === 2 ? [{ tool: "list_files", path: "working" }] : [])], "Neutral tool fixture.\n")
      : structuredAnswer({ body: AUTHOR_BODY, note: "Neutral research note.\n" }));
  });
  const tools = new ScriptedTools(async operation => {
    if (operation.position === pausePosition && !pausedCalls.has(operation.callId)) {
      pausedCalls.add(operation.callId);
      await holder.engine!.pause();
    }
    return { outcome: "completed", summary: `Neutral saved result ${operation.position}.`, output: `neutral output ${operation.position}\n` };
  });
  const engineOptions: EngineOptions = { ...options, provider, tools, store: { ...options.store,
    beforeWrite: async (relative, mutation) => {
      await options.store?.beforeWrite?.(relative, mutation);
      if (!backoffArmed || relative !== "run/activity.jsonl" || mutation !== "append") return;
      const record = rescueAttemptPaths(FIRST, 1).record;
      if (!await exists(root, record)) return;
      const attempt = await readJson<{ outcome: string; detail: string }>(root, record);
      if (attempt.outcome !== "started" || !attempt.detail.includes("waiting")) return;
      // The waiting journal is durable. Hold the existing activity append before the real timer
      // begins, so observing/mutating/copying this checkpoint cannot race a 300 ms state window.
      backoffArmed = false;
      backoffHeld = true;
      await backoffReleased.promise;
    },
  } };
  holder.engine = await LightweightEngine.open(root, engineOptions);
  const initial = await holder.engine.advance();
  assert.deepEqual(initial.view.machine, { kind: "waiting_user", reason: "user_paused" });
  const blockedCallId = provider.callIds[0];
  assert.equal((await readMeta(root, blockedCallId)).status, "received");
  assert.equal((await readJson<ToolOpRecord>(root, toolRoundPaths(blockedCallId).op(pausePosition))).status, "result_saved");
  assert.equal(await exists(root, toolRoundPaths(blockedCallId).op(pausePosition + 1)), false);
  const originalAnswer = await readBytes(root, callPaths(blockedCallId).answer);
  const originalOp = await readBytes(root, toolRoundPaths(blockedCallId).op(1));
  return { root, holder, provider, tools, rescueCalls, blockedCallId, originalAnswer, originalOp, engineOptions,
    backoff: { arm: () => { backoffArmed = true; }, held: () => backoffHeld, release: () => backoffReleased.resolve() } };
}

async function damage(root: string, callId: string, text = BAD_JSON) {
  await fs.writeFile(path.join(root, toolRoundPaths(callId).round), text);
}

const capacityFailure = (status = 503) => {
  const classified = classifyHttpFailure(status, JSON.stringify({ error: { type: "overloaded_error", message: "The provider is overloaded." } }));
  assert.equal(classified.class, 1);
  return classified.failure;
};

async function waitForRescueBackoff(f: Awaited<ReturnType<typeof fixture>>) {
  // Observe the stable test-held boundary, retaining the original five-second assertion timeout.
  await waitFor(f.backoff.held);
  const record = rescueAttemptPaths(FIRST, 1).record;
  const attempt = await readJson<{ outcome: string; detail: string }>(f.root, record);
  assert.equal(attempt.outcome, "started");
  assert.ok(attempt.detail.includes("waiting"));
}

for (const status of [429, 503, 529]) test(`technical rescue: confirmed HTTP ${status} capacity refusal consumes another attempt and then repairs`, async t => {
  let diagnoses = 0;
  const f = await fixture(t, () => {
    if (++diagnoses === 1) throw capacityFailure(status);
    return answer(REBUILD);
  }, true, { runtime: { technicalRetryDelaysMs: [1, 1] } });
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(f.rescueCalls.length, 2);
  const attempts = await readRescueAttempts(f.holder.engine!.store, FIRST);
  assert.deepEqual(attempts.map(attempt => [attempt.attempt, attempt.outcome]), [[1, "not_sent"], [2, "repaired"]]);
  assert.ok(attempts[0].detail.includes(`HTTP ${status}`));
  assert.deepEqual((await readMeta(f.root, f.rescueCalls[0])).confirmedFailure, { kind: "not_sent", httpStatus: status });
  const usage = await readUsage(f.holder.engine!.store);
  assert.equal(f.provider.count, 4, "both auxiliary physical requests remain recorded");
  assert.equal(usage.calls.records, 4);
  assert.equal(usage.calls.sent, 3, "the existing budget excludes a request confirmed not processed");
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
  assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
  assert.deepEqual(f.tools.operations.map(op => [op.callId, op.position]), [[f.blockedCallId, 1], [f.blockedCallId, 2]]);
  const delivery = await readDelivery(f.root, FIRST);
  assert.equal(await readText(f.root, delivery.bodyPath), AUTHOR_BODY);
  assert.ok(f.rescueCalls.every(callId => !delivery.callIds.includes(callId)));
});

test("technical rescue: three confirmed capacity failures exhaust the durable stage allowance without restart replay", async t => {
  let diagnoses = 0;
  const f = await fixture(t, () => { throw capacityFailure([429, 503, 529][diagnoses++]); }, true,
    { runtime: { technicalRetryDelaysMs: [1, 1] } });
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 3);
  const attempts = await readRescueAttempts(f.holder.engine!.store, FIRST);
  assert.deepEqual(attempts.map(attempt => [attempt.attempt, attempt.outcome]), [[1, "not_sent"], [2, "not_sent"], [3, "not_sent"]]);
  assert.ok(attempts.every(attempt => attempt.endedAt));
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.executeExit("retry");
  assert.equal(f.rescueCalls.length, 3);
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
});

test("technical rescue: an empty existing retry allowance stops after one confirmed capacity failure", async t => {
  const f = await fixture(t, () => { throw capacityFailure(); }, true, { runtime: { technicalRetryDelaysMs: [] } });
  await damage(f.root, f.blockedCallId);
  assert.ok(isPause((await f.holder.engine!.resume()).view, "storage_io"));
  assert.equal(f.rescueCalls.length, 1);
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.executeExit("retry");
  assert.equal(f.rescueCalls.length, 1, "restart does not grant a new retry allowance");
});

for (const [kind, status, localRefusal] of [["context_rejected", 413, false], ["model_unavailable", 401, false], ["model_unavailable", undefined, true]] as const)
  test(`technical rescue: ${kind}${localRefusal ? " local configuration" : ` HTTP ${status}`} preserves its classification without retry`, async t => {
    const f = await fixture(t, () => { throw new ProviderFailure(kind, "Neutral confirmed refusal.", status, { localRefusal }); }, true,
      { runtime: { technicalRetryDelaysMs: [1, 1] } });
    await damage(f.root, f.blockedCallId);
    const result = await f.holder.engine!.resume();
    assert.ok(isPause(result.view, "storage_io"));
    assert.equal(f.rescueCalls.length, 1);
    const meta = await readMeta(f.root, f.rescueCalls[0]);
    assert.deepEqual(meta.confirmedFailure, { kind, ...(status !== undefined ? { httpStatus: status } : {}) });
    assert.equal(meta.notSent === true, localRefusal);
    const [attempt] = await readRescueAttempts(f.holder.engine!.store, FIRST);
    assert.ok(attempt.detail.includes(kind));
    assert.equal(attempt.detail.includes("HTTP"), status !== undefined);
    assert.equal(f.tools.count, 1);
  });

for (const failure of [new Error("Selected model is at capacity. Please try a different model."),
  classifyHttpFailure(503, '{"message":"upstream request timeout"}'), classifyHttpFailure(500, "neutral server failure")]) {
  const error = failure instanceof Error ? failure : (assert.equal(failure.class, 4), failure.error);
  test(`technical rescue: unproved ${error.message.slice(0, 50)} remains unknown and is never retried`, async t => {
    const f = await fixture(t, () => { throw error; }, true, { runtime: { technicalRetryDelaysMs: [1, 1] } });
    await damage(f.root, f.blockedCallId);
    const result = await f.holder.engine!.resume();
    assert.ok(isPause(result.view, "storage_io"));
    assert.equal(f.rescueCalls.length, 1);
    assert.equal((await readMeta(f.root, f.rescueCalls[0])).status, "unknown");
    assert.equal((await readRescueAttempts(f.holder.engine!.store, FIRST))[0].outcome, "unknown");
    f.holder.engine = await restart(f.root, f.engineOptions);
    await f.holder.engine.executeExit("retry");
    assert.equal(f.rescueCalls.length, 1);
    assert.equal(f.tools.count, 1);
  });
}

for (const control of ["pause", "stop"] as const) test(`technical rescue: ${control} interrupts capacity backoff without another diagnosis`, async t => {
  const f = await fixture(t, () => { throw capacityFailure(); }, true, { runtime: { technicalRetryDelaysMs: [5_000, 5_000] } });
  await damage(f.root, f.blockedCallId);
  f.backoff.arm();
  const running = f.holder.engine!.resume();
  await waitForRescueBackoff(f);
  await f.holder.engine![control]();
  f.backoff.release();
  const result = await running;
  assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "stop" ? "user_stopped" : "user_paused" });
  assert.equal(f.rescueCalls.length, 1);
  const [attempt] = await readRescueAttempts(f.holder.engine!.store, FIRST);
  assert.equal(attempt.outcome, "not_sent");
  assert.ok(attempt.endedAt);
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.resume();
  assert.equal(f.rescueCalls.length, 1, "a later resume cannot recreate the interrupted live retry");
  assert.equal(f.tools.count, 1);
});

test("technical rescue: live capacity backoff is charged once to the task and stage, then retained after repair", async t => {
  let milliseconds = Date.UTC(2026, 10, 2), diagnoses = 0;
  const f = await fixture(t, () => {
    if (++diagnoses === 1) throw capacityFailure();
    return answer(REBUILD);
  }, true, { clock: () => new Date(milliseconds), runtime: { technicalRetryDelaysMs: [500, 500] } });
  await damage(f.root, f.blockedCallId);
  f.backoff.arm();
  const running = f.holder.engine!.resume();
  await waitForRescueBackoff(f);
  milliseconds += 5_000;
  const [attempt] = await readRescueAttempts(f.holder.engine!.store, FIRST), now = new Date(milliseconds).toISOString();
  assert.equal(attempt.endedAt, undefined, "the owning attempt remains live while it waits");
  assert.equal((await readUsage(f.holder.engine!.store, NO_DECLARED_PRICES, { rescueCallId: attempt.callId, at: now })).time.activeMs, 5_000);
  assert.equal((await readUsage(f.holder.engine!.store)).time.activeMs, null, "a restart cannot infer this live wait's end");
  assert.equal((await readStageActiveTiming(f.holder.engine!.store, FIRST, now, { rescueCallId: attempt.callId })).knownMs, 5_000);
  f.backoff.release();
  const result = await running;
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal((await readUsage(f.holder.engine!.store)).time.activeMs, 5_000, "API overlap and the next attempt do not double-count the wait");
  assert.equal((await readStageActiveTiming(f.holder.engine!.store, FIRST, now)).knownMs, 5_000);
});

test("technical rescue: a saved crash snapshot during capacity backoff never recreates the retry or invents its end", async t => {
  let milliseconds = Date.UTC(2026, 10, 2);
  const f = await fixture(t, () => { throw capacityFailure(); }, true,
    { clock: () => new Date(milliseconds), runtime: { technicalRetryDelaysMs: [5_000, 5_000] } });
  await damage(f.root, f.blockedCallId);
  f.backoff.arm();
  const running = f.holder.engine!.resume();
  let snapshot: string;
  try {
    await waitForRescueBackoff(f);
    // The waiting journal is saved and the next append is test-held before opening its file.
    // The tree stays quiescent throughout the plain copy, without depending on timer speed.
    milliseconds += 2_000;
    snapshot = await copyTask(t, { root: f.root });
  } finally {
    // End the live fixture; only the independent bytes captured before this Stop
    // represent the interrupted process. Its later observed end cannot reach the copy.
    await f.holder.engine!.stop();
    f.backoff.release();
    await running;
  }
  const auxiliaryId = f.rescueCalls[0], relative = rescueAttemptPaths(FIRST, 1).record;
  const savedJournal = await readBytes(snapshot, relative);
  const before = await readJson<{ outcome: string; detail: string; endedAt?: string }>(snapshot, relative);
  assert.equal(before.outcome, "started");
  assert.ok(before.detail.includes("waiting"));
  assert.equal(before.endedAt, undefined);
  assert.equal((await readMeta(snapshot, auxiliaryId)).status, "no_response_confirmed");
  const freshProvider = new ScriptedProvider(() => { throw new Error("A crash snapshot must not dispatch a replacement diagnosis."); });
  const freshTools = new ScriptedTools(() => { throw new Error("A completed operation must not be replayed after a crash."); });
  const restored = await restart(snapshot, { ...f.engineOptions, provider: freshProvider, tools: freshTools });
  assert.ok(isPause((await restored.resume()).view, "storage_io"));
  assert.ok(isPause((await restored.executeExit("retry")).view, "storage_io"));
  assert.equal(freshProvider.count, 0);
  assert.equal(freshTools.count, 0);
  assert.deepEqual(await readBytes(snapshot, relative), savedJournal, "restart preserves the unfinished wait without a manufactured end");
  const [attempt] = await readRescueAttempts(restored.store, FIRST);
  assert.equal(attempt.endedAt, undefined);
  assert.equal((await readUsage(restored.store)).time.activeMs, null, "the copied wait has no live owner or observed end");
  const timing = await readStageActiveTiming(restored.store, FIRST, new Date(milliseconds).toISOString());
  assert.equal(timing.running, false);
  assert.equal(timing.unmeasured, 1);
  assert.deepEqual(await readBytes(snapshot, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
  assert.equal(await exists(snapshot, toolRoundPaths(f.blockedCallId).op(2)), false);
  assert.deepEqual(await readBytes(snapshot, callPaths(f.blockedCallId).answer), f.originalAnswer);
  assert.equal(await readText(snapshot, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

test("technical rescue: a hard time budget reached during capacity backoff blocks another diagnosis", async t => {
  let milliseconds = Date.UTC(2026, 10, 2);
  const f = await fixture(t, () => { throw capacityFailure(); }, true,
    { clock: () => new Date(milliseconds), runtime: { technicalRetryDelaysMs: [300, 300] } });
  assert.equal((await f.holder.engine!.setRunSettings({ timeLimitMs: 1_000 })).rejection, undefined);
  await damage(f.root, f.blockedCallId);
  f.backoff.arm();
  const running = f.holder.engine!.resume();
  await waitForRescueBackoff(f);
  milliseconds += 2_000;
  f.backoff.release();
  const result = await running;
  assert.ok(isPause(result.view, "hard_budget"));
  assert.equal(f.rescueCalls.length, 1);
  assert.equal((await readUsage(f.holder.engine!.store)).time.activeMs, 2_000);
  assert.equal(f.tools.count, 1);
});

test("technical rescue: an original answer changed during capacity backoff cannot authorize another diagnosis", async t => {
  const f = await fixture(t, () => { throw capacityFailure(); }, true, { runtime: { technicalRetryDelaysMs: [300, 300] } });
  await damage(f.root, f.blockedCallId);
  f.backoff.arm();
  const running = f.holder.engine!.resume();
  await waitForRescueBackoff(f);
  await fs.appendFile(path.join(f.root, callPaths(f.blockedCallId).answer), "Changed outside text.\n");
  f.backoff.release();
  const result = await running;
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
  assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
});

test("technical rescue: a saved operation identity changed during capacity backoff cannot authorize another diagnosis", async t => {
  const f = await fixture(t, () => { throw capacityFailure(); }, true, { runtime: { technicalRetryDelaysMs: [300, 300] } });
  await damage(f.root, f.blockedCallId);
  f.backoff.arm();
  const running = f.holder.engine!.resume();
  await waitForRescueBackoff(f);
  const relative = toolRoundPaths(f.blockedCallId).op(1), op = await readJson<ToolOpRecord>(f.root, relative);
  const changed = JSON.stringify({ ...op, stageId: LIGHTWEIGHT_STAGES[1].id });
  await fs.writeFile(path.join(f.root, relative), changed);
  f.backoff.release();
  const result = await running;
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, relative), changed, "the conflicting operation is preserved for reconciliation");
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
});

test("normal tool checkpoint resumes without any rescue API call", async t => {
  const f = await fixture(t);
  const result = await f.holder.engine!.resume();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(f.provider.count, 2);
  assert.equal(f.rescueCalls.length, 0);
  assert.deepEqual(await readRescueAttempts(f.holder.engine!.store), []);
  assert.equal(f.tools.count, 2);
  await assertInvariants(f.root);
});

test("healthy task with a damaged optional rescue policy still delivers across restart without auxiliary calls", async t => {
  const f = await fixture(t);
  const damagedPolicy = "{ neutral damaged optional policy\n";
  await fs.writeFile(path.join(f.root, RESCUE_POLICY_PATH), damagedPolicy);
  f.holder.engine = await restart(f.root, f.engineOptions);
  const result = await f.holder.engine.resume();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(f.provider.count, 2);
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.tools.count, 2);
  assert.equal(await readText(f.root, RESCUE_POLICY_PATH), damagedPolicy);
  assert.deepEqual(await readRescueAttempts(f.holder.engine.store), []);
});

for (const [label, change] of [
  ["parseable bad round with foreign callId", { callId: "call-00000000-0000-4000-8000-000000000099" }],
  ["bad-schema round with foreign stageId", { schemaVersion: 99, stageId: LIGHTWEIGHT_STAGES[1].id }],
  ["valid-schema round with foreign stageId", { stageId: LIGHTWEIGHT_STAGES[1].id }],
] as const) {
  test(`${label} pauses without rescue or further tools`, async t => {
    const f = await fixture(t);
    const original = await readJson<ToolRoundRecord>(f.root, toolRoundPaths(f.blockedCallId).round);
    const badBytes = JSON.stringify({ ...original, ...change });
    await damage(f.root, f.blockedCallId, badBytes);
    const result = await f.holder.engine!.resume();
    assert.ok(isPause(result.view, "storage_io"));
    assert.equal(f.rescueCalls.length, 0);
    assert.equal(f.provider.count, 1);
    assert.equal(f.tools.count, 1);
    assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), badBytes);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
  });
}

test("a whole fenced technical action uses the real recovery path while its raw reply remains unchanged", async t => {
  const raw = `\uFEFF\n\`\`\`json\n${REBUILD}\n\`\`\`\n`;
  const f = await fixture(t, () => answer(raw));
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(await readText(f.root, callPaths(f.rescueCalls[0]).answer), raw);
  assert.equal(await readText(f.root, (await readDelivery(f.root, FIRST)).bodyPath), AUTHOR_BODY);
  assert.equal(f.tools.count, 2);
});

for (const [label, corrupt] of [["invalid JSON", BAD_JSON], ["invalid schema", JSON.stringify({ schemaVersion: 99 })]] as const) {
  test(`${label}: real rescue rebuilds the derived round, preserves originals and never repeats saved operations`, async t => {
    const f = await fixture(t);
    await damage(f.root, f.blockedCallId, corrupt);
    const result = await f.holder.engine!.resume();
    assert.deepEqual(result.view.position?.delivered, [FIRST]);
    assert.equal(f.rescueCalls.length, 1);
    assert.equal(f.provider.count, 3, "author tool answer, one technical action, then author delivery");
    assert.deepEqual(f.tools.operations.map(op => [op.callId, op.position]), [[f.blockedCallId, 1], [f.blockedCallId, 2]]);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
    const attempts = await readRescueAttempts(f.holder.engine!.store, FIRST);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].outcome, "repaired");
    assert.equal(attempts[0].answerSha256, sha(f.originalAnswer));
    assert.equal(attempts[0].badRoundSha256, sha(corrupt));
    assert.ok(attempts[0].preservedRoundPath);
    assert.equal(await readText(f.root, attempts[0].preservedRoundPath), corrupt);
    const rebuilt = await readJson<ToolRoundRecord>(f.root, toolRoundPaths(f.blockedCallId).round);
    assert.equal(rebuilt.callId, f.blockedCallId);
    assert.equal(rebuilt.stageId, FIRST);
    assert.deepEqual(rebuilt.entries.map(entry => entry.position), [1, 2]);
    const delivery = await readDelivery(f.root, FIRST);
    const auxiliaryId = f.rescueCalls[0];
    assert.ok(!delivery.callIds.includes(auxiliaryId), "technical answer is not a delivered answer segment");
    assert.ok(!delivery.stageCallIds?.includes(auxiliaryId), "auxiliary call is excluded from the scientific chain");
    assert.ok(!delivery.toolRoundCallIds?.includes(auxiliaryId));
    assert.equal(await readText(f.root, delivery.bodyPath), AUTHOR_BODY);
    const rounds = await readJson<RoundsFile>(f.root, "run/rounds.json");
    assert.equal(rounds.byStage[FIRST]?.answers.length, 1, "rescue is not an author/tool round");
    assert.ok(!f.provider.requests.at(-1)!.requestText.includes(REBUILD), "auxiliary reply is not passed to the next author");
    const diagnostic = f.provider.requests.find(request => request.callId === auxiliaryId)!.requestText;
    assert.ok(!diagnostic.includes("sources/neutral.txt"), "tool arguments remain local");
    assert.ok(!diagnostic.includes("Neutral tool fixture."), "raw author answer remains local");
    const usage = await readUsage(f.holder.engine!.store);
    assert.equal(usage.calls.sent, 3, "the actual auxiliary API request is charged");
    assert.equal(usage.calls.byChannel.api, 3);
    await assertInvariants(f.root);
  });
}

test("a task without recorded rescue policy retains its original storage pause without an auxiliary request", async t => {
  const f = await fixture(t, () => answer(REBUILD), false);
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.provider.count, 1);
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

test("an explicit stop action declines repair and preserves the original checkpoint", async t => {
  const f = await fixture(t, () => answer(JSON.stringify({ action: "stop" })));
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.tools.count, 1);
  assert.equal(f.rescueCalls.length, 1);
  assert.equal((await readRescueAttempts(f.holder.engine!.store))[0].outcome, "declined");
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
});

test("forbidden actions cannot write files and consume only the durable three-attempt allowance", async t => {
  const f = await fixture(t, () => answer(JSON.stringify({ action: "write_file", path: "sources/forbidden.txt", content: "not permitted" })));
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 3);
  assert.equal(f.tools.count, 1);
  assert.equal(await exists(f.root, "sources/forbidden.txt"), false);
  const attempts = await readRescueAttempts(f.holder.engine!.store, FIRST);
  assert.deepEqual(attempts.map(attempt => [attempt.attempt, attempt.outcome]), [[1, "invalid_action"], [2, "invalid_action"], [3, "invalid_action"]]);
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.executeExit("retry");
  assert.equal(f.rescueCalls.length, 3, "restart and retry cannot reserve a fourth attempt");
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

test("a saved operation identity mismatch refuses reconstruction before any rescue API request", async t => {
  const f = await fixture(t);
  const opPath = toolRoundPaths(f.blockedCallId).op(1);
  const op = await readJson<ToolOpRecord>(f.root, opPath);
  await fs.writeFile(path.join(f.root, opPath), JSON.stringify({ ...op, params: { path: "sources/different.txt" } }));
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

test("saved output bytes that no longer match the operation receipt cannot be repaired by the API", async t => {
  const f = await fixture(t);
  const op = await readJson<ToolOpRecord>(f.root, toolRoundPaths(f.blockedCallId).op(1));
  assert.ok(op.result?.outputPath);
  await fs.appendFile(path.join(f.root, op.result.outputPath), "Neutral changed output.\n");
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

test("an answer changed while diagnosis is in flight fails the second binding check", async t => {
  const held = deferred<ProviderAnswer>();
  const f = await fixture(t, () => held.promise);
  await damage(f.root, f.blockedCallId);
  const pending = f.holder.engine!.resume();
  await waitFor(() => f.rescueCalls.length === 1);
  await fs.appendFile(path.join(f.root, callPaths(f.blockedCallId).answer), "\nNeutral concurrent change.\n");
  held.resolve(answer(REBUILD));
  const result = await pending;
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal((await readRescueAttempts(f.holder.engine!.store))[0].outcome, "verification_failed");
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

for (const control of ["pause", "stop"] as const) {
  test(`${control} during auxiliary API wait withholds repair and never runs the second tool`, async t => {
    const held = deferred<ProviderAnswer>();
    const f = await fixture(t, () => held.promise, true, { stopGraceMs: 5 });
    await damage(f.root, f.blockedCallId);
    const pending = f.holder.engine!.resume();
    await waitFor(() => f.rescueCalls.length === 1);
    await f.holder.engine![control]();
    held.resolve(answer(REBUILD));
    const result = await pending;
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
    assert.equal(f.rescueCalls.length, 1);
    assert.equal(f.tools.count, 1);
    assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.deepEqual((await readState(f.root)).position.delivered, []);
  });
}

test("an auxiliary answer arriving after Stop grace is saved without repairing, resending or advancing", async t => {
  const held = deferred<ProviderAnswer>();
  const f = await fixture(t, () => held.promise, true, { stopGraceMs: 1 });
  await damage(f.root, f.blockedCallId);
  const pending = f.holder.engine!.resume();
  await waitFor(() => f.rescueCalls.length === 1);
  await f.holder.engine!.stop();
  const stopped = await pending;
  assert.deepEqual(stopped.view.machine, { kind: "waiting_user", reason: "user_stopped" });
  const auxiliaryId = f.rescueCalls[0];
  assert.equal((await readMeta(f.root, auxiliaryId)).status, "sent_after_stop");
  held.resolve(answer(REBUILD));
  await waitFor(async () => (await readMeta(f.root, auxiliaryId)).status === "received");
  assert.equal(await readText(f.root, callPaths(auxiliaryId).answer), REBUILD);
  assert.deepEqual((await readState(f.root)).position.delivered, []);
  assert.deepEqual((await readState(f.root)).machine, { kind: "waiting_user", reason: "user_stopped" });
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.advance();
  assert.equal(f.rescueCalls.length, 1, "late receipt reconciliation cannot resend the auxiliary request");
  assert.equal(f.tools.count, 1);
  assert.deepEqual((await readState(f.root)).position.delivered, []);
});

test("unknown auxiliary outcome is preserved across restart and retry without automatic resend", async t => {
  const f = await fixture(t, () => { throw new Error("Neutral transport outcome unknown."); });
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 1);
  assert.equal((await readMeta(f.root, f.rescueCalls[0])).status, "unknown");
  assert.equal((await readRescueAttempts(f.holder.engine!.store))[0].outcome, "unknown");
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.executeExit("retry");
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 1);
  assert.deepEqual((await readState(f.root)).position.delivered, []);
});

test("successful repairs retain the same three-attempt stage lineage across redo and restart", async t => {
  const f = await fixture(t);
  let blocked = f.blockedCallId;
  for (let pass = 1; pass <= 4; pass++) {
    await damage(f.root, blocked);
    const result = await f.holder.engine!.resume();
    if (pass <= 3) {
      assert.deepEqual(result.view.position?.delivered, [FIRST]);
      assert.equal(f.rescueCalls.length, pass);
      assert.equal((await f.holder.engine!.redoStage(FIRST)).redo?.status, "completed");
      f.holder.engine = await restart(f.root, f.engineOptions);
      const next = await f.holder.engine.advance();
      assert.deepEqual(next.view.machine, { kind: "waiting_user", reason: "user_paused" });
      blocked = (await readState(f.root)).openCall!.callId;
    } else {
      assert.ok(isPause(result.view, "storage_io"));
      assert.equal(f.rescueCalls.length, 3, "redo does not reset the original stage allowance");
      assert.equal(f.tools.count, 7, "three complete tool pairs and the fourth saved first operation");
    }
  }
  assert.deepEqual((await readRescueAttempts(f.holder.engine!.store, FIRST)).map(attempt => attempt.attempt), [1, 2, 3]);
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
});

test("the real request hard budget blocks auxiliary dispatch rather than granting a free rescue request", async t => {
  const f = await fixture(t);
  await f.holder.engine!.setRequestLimit(1);
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "hard_budget"));
  assert.equal(f.provider.count, 1);
  assert.equal(f.rescueCalls.length, 0);
  assert.equal((await readUsage(f.holder.engine!.store)).calls.sent, 1);
  assert.equal(f.tools.count, 1);
});

test("local rescue preparation that exhausts the time budget cannot dispatch its planner API", async t => {
  let milliseconds = Date.UTC(2026, 10, 2);
  let advanceDuringPreparation = false;
  const f = await fixture(t, () => answer(REBUILD), true, {
    clock: () => new Date(milliseconds),
    store: { beforeWrite: relative => {
      if (advanceDuringPreparation && relative.endsWith("/request.md")) {
        advanceDuringPreparation = false;
        milliseconds += 2_000;
      }
    } },
  });
  assert.equal((await f.holder.engine!.setRunSettings({ timeLimitMs: 1_000 })).rejection, undefined);
  await damage(f.root, f.blockedCallId);
  advanceDuringPreparation = true;
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "hard_budget"));
  assert.equal(advanceDuringPreparation, false, "the actual auxiliary request preparation consumed the injected local time");
  assert.equal(f.provider.count, 1);
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.tools.count, 1);
  const attempts = await readRescueAttempts(f.holder.engine!.store, FIRST);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].outcome, "not_sent");
  assert.equal((await readMeta(f.root, attempts[0].callId)).notSent, true);
  const usage = await readUsage(f.holder.engine!.store);
  assert.equal(usage.calls.sent, 1);
  assert.equal(usage.time.activeMs, 2_000, "preparation is charged even though its API was withheld");
});

test("a strictly advancing clock preserves valid rescue journal end/history timestamps", async t => {
  let milliseconds = Date.UTC(2026, 10, 2);
  const f = await fixture(t, () => answer(REBUILD), true, { clock: () => new Date(milliseconds++) });
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  const attempts = await readRescueAttempts(f.holder.engine!.store, FIRST);
  assert.equal(attempts[0].outcome, "repaired");
  assert.equal(attempts[0].history.at(-1)?.endedAt, attempts[0].endedAt);
  assert.ok(Date.parse(attempts[0].endedAt!) >= Date.parse(attempts[0].startedAt));
});

for (const boundary of ["attempt reservation", "bad-round archive", "replacement round install"] as const) {
  test(`persistent write failure at ${boundary} pauses and preserves the original checkpoint`, async t => {
    let armed = false;
    let target = "";
    let injected = 0;
    const f = await fixture(t, () => answer(REBUILD), true, {
      store: { beforeWrite: (relative, mutation) => {
        if (armed && mutation === "write" && relative === target) {
          injected++;
          throw new Error(`Neutral persistent ${boundary} write fault.`);
        }
      } },
    });
    const attemptPaths = rescueAttemptPaths(FIRST, 1);
    target = boundary === "attempt reservation" ? attemptPaths.record
      : boundary === "bad-round archive" ? attemptPaths.badRound
        : toolRoundPaths(f.blockedCallId).round;
    await damage(f.root, f.blockedCallId);
    armed = true;
    const result = await f.holder.engine!.resume();
    assert.ok(injected > 0, "the intended production write boundary was reached");
    assert.ok(isPause(result.view, "storage_io"));
    assert.deepEqual((await readState(f.root)).position.delivered, []);
    assert.equal(f.rescueCalls.length, boundary === "attempt reservation" ? 0 : 1);
    assert.equal(f.provider.count, boundary === "attempt reservation" ? 1 : 2);
    assert.equal(f.tools.count, 1, "the saved first operation is retained and the second never runs");
    assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).op(2)), false);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
    const originalKept = await exists(f.root, toolRoundPaths(f.blockedCallId).round);
    const archiveKept = await exists(f.root, attemptPaths.badRound);
    assert.ok(originalKept || archiveKept, "the original damaged checkpoint is retained");
    if (originalKept) assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
    if (archiveKept) assert.equal(await readText(f.root, attemptPaths.badRound), BAD_JSON);
  });
}

test("a missing first operation before a real saved second result cannot be reconstructed and replayed", async t => {
  const f = await fixture(t, () => answer(REBUILD), true, {}, 2);
  const secondPath = toolRoundPaths(f.blockedCallId).op(2);
  const secondBytes = await readBytes(f.root, secondPath);
  const first = JSON.parse(f.originalOp.toString("utf8")) as ToolOpRecord;
  await fs.unlink(path.join(f.root, toolRoundPaths(f.blockedCallId).op(1)));
  if (first.result?.outputPath) await fs.unlink(path.join(f.root, first.result.outputPath));
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.provider.count, 1);
  assert.equal(f.tools.count, 2, "neither completed operation is dispatched again");
  assert.deepEqual((await readState(f.root)).position.delivered, []);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).op(1)), false);
  assert.deepEqual(await readBytes(f.root, secondPath), secondBytes);
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

test("an orphan saved output without its operation record prevents replay and rescue dispatch", async t => {
  const f = await fixture(t);
  const first = JSON.parse(f.originalOp.toString("utf8")) as ToolOpRecord;
  assert.ok(first.result?.outputPath);
  const outputBytes = await readBytes(f.root, first.result.outputPath);
  await fs.unlink(path.join(f.root, toolRoundPaths(f.blockedCallId).op(1)));
  await damage(f.root, f.blockedCallId);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.provider.count, 1);
  assert.equal(f.tools.count, 1);
  assert.deepEqual((await readState(f.root)).position.delivered, []);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).op(1)), false);
  assert.deepEqual(await readBytes(f.root, first.result.outputPath), outputBytes);
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
});

for (const inconsistency of ["prepared with completed activity", "saved result with nonfinal history"] as const) {
  test(`${inconsistency} is ambiguous and cannot authorize reconstruction`, async t => {
    const f = await fixture(t);
    const first = JSON.parse(f.originalOp.toString("utf8")) as ToolOpRecord;
    const altered = inconsistency === "prepared with completed activity" ? { ...first, status: "prepared" }
      : { ...first, history: first.history.slice(0, -1) };
    const badOp = JSON.stringify(altered);
    await fs.writeFile(path.join(f.root, toolRoundPaths(f.blockedCallId).op(1)), badOp);
    await damage(f.root, f.blockedCallId);
    const result = await f.holder.engine!.resume();
    assert.ok(isPause(result.view, "storage_io"));
    assert.equal(f.rescueCalls.length, 0);
    assert.equal(f.provider.count, 1);
    assert.equal(f.tools.count, 1);
    assert.deepEqual((await readState(f.root)).position.delivered, []);
    assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).op(1)), badOp);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
  });
}

test("a missing no-output operation with genuine file provenance cannot be replayed", async t => {
  const { root } = await newTask(t, { technicalRescue: true });
  const holder: { engine?: LightweightEngine } = {};
  const sourceTools = new SourceTools({ cacheRoot: null, fetch: async () => { throw new Error("This neutral local-file fixture forbids network calls."); } });
  const tools = new ScriptedTools(async operation => {
    const result = await sourceTools.execute(operation);
    if (operation.position === 1) await holder.engine!.pause();
    return result;
  });
  const provider = new ScriptedProvider(() => answer(toolBlock([
    { tool: "write_file", path: "working/neutral-saved.txt", content: "Neutral local fixture.\n" },
    { tool: "list_files", path: "working" },
  ])));
  holder.engine = await LightweightEngine.open(root, { provider, tools });
  const initial = await holder.engine.advance();
  assert.deepEqual(initial.view.machine, { kind: "waiting_user", reason: "user_paused" });
  const blocked = provider.callIds[0];
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(blocked).op(1));
  assert.equal(op.status, "result_saved");
  assert.equal(op.result?.outputPath, undefined, "real write_file keeps provenance without an output text artifact");
  const originalAnswer = await readBytes(root, callPaths(blocked).answer);
  const fileBytes = await readBytes(root, "working/neutral-saved.txt");
  const provenanceBytes = await readBytes(root, "run/files.jsonl");
  assert.ok(provenanceBytes.toString("utf8").includes(op.opId), "the executed operation has genuine production-tool evidence");
  await fs.unlink(path.join(root, toolRoundPaths(blocked).op(1)));
  await damage(root, blocked);
  const result = await holder.engine.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(provider.count, 1, "no auxiliary API diagnosis or author delivery request is sent");
  assert.equal(tools.count, 1);
  assert.deepEqual((await readState(root)).position.delivered, []);
  assert.equal(await exists(root, toolRoundPaths(blocked).op(1)), false);
  assert.deepEqual(await readBytes(root, callPaths(blocked).answer), originalAnswer);
  assert.deepEqual(await readBytes(root, "working/neutral-saved.txt"), fileBytes);
  assert.deepEqual(await readBytes(root, "run/files.jsonl"), provenanceBytes);
  assert.equal(await readText(root, toolRoundPaths(blocked).round), BAD_JSON);
});

for (const alias of ["uppercase operation JSON", "case-changed output filename"] as const) {
  test(`${alias} is refused without relying on case-sensitive filesystem lookup`, async t => {
    const f = await fixture(t);
    const opPath = toolRoundPaths(f.blockedCallId).op(1);
    const op = JSON.parse(f.originalOp.toString("utf8")) as ToolOpRecord;
    assert.ok(op.result?.outputPath);
    const originalPath = alias === "uppercase operation JSON" ? opPath : op.result.outputPath;
    const renamedPath = alias === "uppercase operation JSON" ? originalPath.replace(/\.json$/, ".JSON")
      : originalPath.replace(/\.output\.txt$/, ".Output.txt");
    const originalBytes = await readBytes(f.root, originalPath);
    await fs.rename(path.join(f.root, originalPath), path.join(f.root, renamedPath));
    assert.ok((await fs.readdir(path.join(f.root, path.posix.dirname(originalPath)))).includes(path.posix.basename(renamedPath)),
      "the fixture actually changed the on-disk filename casing");
    await damage(f.root, f.blockedCallId);
    const result = await f.holder.engine!.resume();
    assert.ok(isPause(result.view, "storage_io"));
    assert.equal(f.rescueCalls.length, 0);
    assert.equal(f.provider.count, 1);
    assert.equal(f.tools.count, 1);
    assert.deepEqual((await readState(f.root)).position.delivered, []);
    assert.deepEqual(await readBytes(f.root, renamedPath), originalBytes);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).round), BAD_JSON);
    if (alias === "case-changed output filename") assert.deepEqual(await readBytes(f.root, opPath), f.originalOp);
  });
}

type DerivedDamage = "missing round" | "missing outside text" | "damaged outside text" | "both missing";
async function damageDerived(root: string, callId: string, kind: DerivedDamage) {
  const paths = toolRoundPaths(callId);
  if (kind === "missing round" || kind === "both missing") await fs.unlink(path.join(root, paths.round));
  if (kind === "missing outside text" || kind === "both missing") await fs.unlink(path.join(root, paths.outside));
  if (kind === "damaged outside text") await fs.writeFile(path.join(root, paths.outside), "Neutral damaged derived outside text.\n");
}

for (const kind of ["missing round", "missing outside text", "damaged outside text", "both missing"] as const) {
  test(`schema 2 ${kind}: real recovery preserves original answers/results and continues only the untouched operation`, async t => {
    const f = await fixture(t, undefined, true, {}, 1, 2);
    const outside = await readBytes(f.root, toolRoundPaths(f.blockedCallId).outside);
    const originalRound = await readBytes(f.root, toolRoundPaths(f.blockedCallId).round);
    await damageDerived(f.root, f.blockedCallId, kind);
    const result = await f.holder.engine!.resume();
    assert.deepEqual(result.view.position?.delivered, [FIRST]);
    assert.equal(f.rescueCalls.length, 1);
    assert.equal(f.provider.count, 3);
    assert.deepEqual(f.tools.operations.map(op => [op.callId, op.position]), [[f.blockedCallId, 1], [f.blockedCallId, 2]]);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
    assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).outside), outside);
    if (kind === "missing outside text" || kind === "damaged outside text")
      assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).round), originalRound, "a healthy derived round is not rewritten");
    const [attempt] = await readRescueAttempts(f.holder.engine!.store);
    assert.equal(attempt.schemaVersion, 2);
    assert.equal(attempt.outcome, "repaired");
    assert.equal(attempt.badRoundSha256, undefined, "v2 does not invent a corrupt-round hash for a missing file");
    assert.equal(attempt.derivedFiles?.find(item => item.kind === "round")?.sha256, kind === "missing round" || kind === "both missing" ? null : sha(originalRound));
    if (kind !== "damaged outside text") assert.equal(attempt.preservedOutsidePath, undefined, "missing or healthy text has no fabricated bad-byte archive");
    else {
      assert.equal(await readText(f.root, attempt.preservedOutsidePath!), "Neutral damaged derived outside text.\n");
      assert.equal(attempt.derivedFiles?.find(item => item.kind === "outside")?.sha256, sha("Neutral damaged derived outside text.\n"));
    }
    assert.equal(attempt.preservedRoundPath, undefined, "a missing or healthy round has no fabricated archive");
    assert.equal(await exists(f.root, rescueAttemptPaths(FIRST, 1).badRound), false);
    assert.equal((await readUsage(f.holder.engine!.store)).calls.sent, 3);
    const delivery = await readDelivery(f.root, FIRST);
    assert.ok(!delivery.callIds.includes(f.rescueCalls[0]));
    assert.equal(await readText(f.root, delivery.bodyPath), AUTHOR_BODY);
    await assertInvariants(f.root);
  });
}

test("schema 2 fresh and healthy saved tool checkpoints make zero auxiliary calls", async t => {
  const f = await fixture(t, undefined, true, {}, 1, 2);
  assert.equal(f.rescueCalls.length, 0, "the first interpretation is normal derivation, not missing-checkpoint damage");
  f.holder.engine = await restart(f.root, f.engineOptions);
  const result = await f.holder.engine.resume();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(f.provider.count, 2);
  assert.equal(f.rescueCalls.length, 0);
  assert.deepEqual(await readRescueAttempts(f.holder.engine.store), []);
});

for (const kind of ["missing round", "missing outside text", "damaged outside text"] as const) {
  test(`saved schema 1 policy retains its original ${kind} behavior without migration or expanded API calls`, async t => {
    const f = await fixture(t);
    const policy = await readBytes(f.root, RESCUE_POLICY_PATH);
    await damageDerived(f.root, f.blockedCallId, kind);
    const result = await f.holder.engine!.resume();
    if (kind === "missing outside text") assert.ok(isPause(result.view, "storage_io"));
    else assert.deepEqual(result.view.position?.delivered, [FIRST]);
    assert.equal(f.rescueCalls.length, 0);
    assert.deepEqual(await readBytes(f.root, RESCUE_POLICY_PATH), policy);
    assert.deepEqual(await readRescueAttempts(f.holder.engine!.store), []);
    if (kind === "missing outside text") assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).outside), false);
    if (kind === "damaged outside text") assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).outside), "Neutral damaged derived outside text.\n");
  });
}

for (const conflict of ["output bytes", "operation identity", "round request", "foreign round identity", "missing completed operation"] as const) {
  test(`schema 2 derived recovery refuses ${conflict} before auxiliary dispatch or replay`, async t => {
    const f = await fixture(t, undefined, true, {}, 1, 2);
    const paths = toolRoundPaths(f.blockedCallId);
    const first = JSON.parse(f.originalOp.toString("utf8")) as ToolOpRecord;
    await damageDerived(f.root, f.blockedCallId, conflict === "output bytes" || conflict === "missing completed operation" ? "missing round" : "missing outside text");
    if (conflict === "output bytes") await fs.appendFile(path.join(f.root, first.result!.outputPath!), "Neutral changed output.");
    if (conflict === "operation identity") await fs.writeFile(path.join(f.root, paths.op(1)), JSON.stringify({ ...first, stageId: LIGHTWEIGHT_STAGES[1].id }));
    if (conflict === "round request" || conflict === "foreign round identity") {
      const round = await readJson<ToolRoundRecord>(f.root, paths.round);
      if (conflict === "foreign round identity") round.callId = "call-00000000-0000-4000-8000-000000000099";
      else round.entries[0].params = { path: "working/changed" };
      await fs.writeFile(path.join(f.root, paths.round), JSON.stringify(round));
    }
    if (conflict === "missing completed operation") {
      await fs.unlink(path.join(f.root, paths.op(1)));
      await fs.unlink(path.join(f.root, first.result!.outputPath!));
    }
    const result = await f.holder.engine!.resume();
    assert.ok(isPause(result.view, "storage_io"));
    assert.equal(f.rescueCalls.length, 0);
    assert.equal(f.provider.count, 1);
    assert.equal(f.tools.count, 1);
    assert.equal(await exists(f.root, paths.op(2)), false);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
    assert.deepEqual((await readState(f.root)).position.delivered, []);
  });
}

test("schema 2 a derived-file path that is a directory is a storage failure, not missing-record rescue", async t => {
  const f = await fixture(t, undefined, true, {}, 1, 2);
  const outside = path.join(f.root, toolRoundPaths(f.blockedCallId).outside);
  await fs.unlink(outside);
  await fs.mkdir(outside);
  const result = await f.holder.engine!.resume();
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.tools.count, 1);
  assert.equal((await fs.stat(outside)).isDirectory(), true);
});

test("schema 2 an unknown auxiliary result for missing text is never resent after restart", async t => {
  const f = await fixture(t, () => { throw new Error("Neutral unknown transport result."); }, true, {}, 1, 2);
  await damageDerived(f.root, f.blockedCallId, "missing outside text");
  assert.ok(isPause((await f.holder.engine!.resume()).view, "storage_io"));
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.executeExit("retry");
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 1);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).outside), false);
  assert.equal((await readRescueAttempts(f.holder.engine.store))[0].outcome, "unknown");
});

for (const control of ["pause", "stop"] as const) {
  test(`schema 2 ${control} during missing-checkpoint diagnosis prevents all restoration and later tools`, async t => {
    const held = deferred<ProviderAnswer>();
    const f = await fixture(t, () => held.promise, true, { stopGraceMs: 5 }, 1, 2);
    await damageDerived(f.root, f.blockedCallId, "both missing");
    const pending = f.holder.engine!.resume();
    await waitFor(() => f.rescueCalls.length === 1);
    await f.holder.engine![control]();
    held.resolve(answer(REBUILD));
    const result = await pending;
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
    assert.equal(f.tools.count, 1);
    assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).round), false);
    assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).outside), false);
    assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
  });
}

test("schema 2 mixed derived failures share one original-stage allowance across redo and restart", async t => {
  const f = await fixture(t, undefined, true, {}, 1, 2);
  let blocked = f.blockedCallId;
  for (const [index, kind] of (["missing round", "missing outside text", "damaged outside text", "both missing"] as const).entries()) {
    await damageDerived(f.root, blocked, kind);
    const result = await f.holder.engine!.resume();
    if (index < 3) {
      assert.deepEqual(result.view.position?.delivered, [FIRST]);
      assert.equal((await f.holder.engine!.redoStage(FIRST)).redo?.status, "completed");
      f.holder.engine = await restart(f.root, f.engineOptions);
      await f.holder.engine.advance();
      blocked = (await readState(f.root)).openCall!.callId;
    } else {
      assert.ok(isPause(result.view, "storage_io"));
      assert.equal(f.rescueCalls.length, 3);
      assert.equal(f.tools.count, 7);
    }
  }
  assert.deepEqual((await readRescueAttempts(f.holder.engine!.store, FIRST)).map(item => item.attempt), [1, 2, 3]);
});

test("schema 2 changed derived bytes during diagnosis fail the second checkpoint binding", async t => {
  const held = deferred<ProviderAnswer>();
  const f = await fixture(t, () => held.promise, true, {}, 1, 2);
  await damageDerived(f.root, f.blockedCallId, "damaged outside text");
  const pending = f.holder.engine!.resume();
  await waitFor(() => f.rescueCalls.length === 1);
  await fs.appendFile(path.join(f.root, toolRoundPaths(f.blockedCallId).outside), "Neutral concurrent mutation.");
  held.resolve(answer(REBUILD));
  const result = await pending;
  assert.ok(isPause(result.view, "storage_io"));
  assert.equal((await readRescueAttempts(f.holder.engine!.store))[0].outcome, "verification_failed");
  assert.equal(f.tools.count, 1);
  assert.match(await readText(f.root, toolRoundPaths(f.blockedCallId).outside), /Neutral concurrent mutation/);
});

test("schema 2 partial derived install resumes from its saved action without another auxiliary call", async t => {
  let armed = false, target = "";
  const f = await fixture(t, undefined, true, { store: { beforeWrite: relative => {
    if (armed && relative === target) throw new Error("Neutral interrupted round install.");
  } } }, 1, 2);
  target = toolRoundPaths(f.blockedCallId).round;
  await damageDerived(f.root, f.blockedCallId, "both missing");
  armed = true;
  const failed = await f.holder.engine!.resume();
  assert.ok(isPause(failed.view, "storage_io"));
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 1);
  assert.equal(await exists(f.root, target), false);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).outside), true, "the first derived install completed before the second failed");
  armed = false;
  f.holder.engine = await restart(f.root, f.engineOptions);
  const resumed = await f.holder.engine.executeExit("retry");
  assert.deepEqual(resumed.view.position?.delivered, [FIRST]);
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 2);
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
  assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
});

test("schema 2 a real saved write_file side effect and its provenance are retained exactly once during text recovery", async t => {
  const { root } = await newTask(t, { technicalRescue: true });
  const holder: { engine?: LightweightEngine } = {};
  const source = new SourceTools({ cacheRoot: null, fetch: async () => { throw new Error("The neutral side-effect fixture forbids network calls."); } });
  const tools = new ScriptedTools(async operation => {
    const result = await source.execute(operation);
    if (operation.position === 1) await holder.engine!.pause();
    return result;
  });
  let authorCalls = 0, rescues = 0;
  const provider = new ScriptedProvider(async request => {
    if ((await readMeta(root, request.callId)).technicalRescue) { rescues++; return answer(REBUILD); }
    return answer(++authorCalls === 1 ? toolBlock([
      { tool: "write_file", path: "working/neutral-effect.txt", content: "Neutral durable side effect.\n" },
      { tool: "list_files", path: "working" },
    ], "Neutral tool explanation.\n") : structuredAnswer({ body: AUTHOR_BODY, note: "Neutral current note.\n" }));
  });
  holder.engine = await LightweightEngine.open(root, { tools, provider });
  assert.deepEqual((await holder.engine.advance()).view.machine, { kind: "waiting_user", reason: "user_paused" });
  const blocked = (await readState(root)).openCall!.callId;
  const opBytes = await readBytes(root, toolRoundPaths(blocked).op(1));
  const op = JSON.parse(opBytes.toString("utf8")) as ToolOpRecord;
  assert.equal(op.status, "result_saved");
  assert.equal(op.result?.outputPath, undefined, "the real write tool leaves file provenance instead of an invented text result artifact");
  const originalAnswer = await readBytes(root, callPaths(blocked).answer);
  const sideEffect = await readBytes(root, "working/neutral-effect.txt");
  const before = await readBytes(root, "run/files.jsonl");
  const registrations = before.toString("utf8").split(/\r?\n/).filter(line => line.includes(op.opId));
  assert.ok(registrations.length > 0);
  await damageDerived(root, blocked, "missing outside text");
  const result = await holder.engine.resume();
  assert.deepEqual(result.view.position?.delivered, [FIRST]);
  assert.equal(rescues, 1);
  assert.equal(provider.count, 3);
  assert.equal(tools.operations.filter(item => item.tool === "write_file").length, 1);
  assert.deepEqual(tools.operations.map(item => item.position), [1, 2]);
  assert.deepEqual(await readBytes(root, "working/neutral-effect.txt"), sideEffect);
  assert.deepEqual(await readBytes(root, toolRoundPaths(blocked).op(1)), opBytes);
  assert.deepEqual(await readBytes(root, callPaths(blocked).answer), originalAnswer);
  assert.deepEqual((await readText(root, "run/files.jsonl")).split(/\r?\n/).filter(line => line.includes(op.opId)), registrations, "restoration does not duplicate the genuine write registration");
  await assertInvariants(root);
});

test("schema 2 invalid actions exhaust the same three reservations without writing missing derived files", async t => {
  const f = await fixture(t, () => answer('{"action":"patch","path":"working/forbidden.txt","content":"forbidden"}'), true, {}, 1, 2);
  await damageDerived(f.root, f.blockedCallId, "both missing");
  assert.ok(isPause((await f.holder.engine!.resume()).view, "storage_io"));
  assert.deepEqual((await readRescueAttempts(f.holder.engine!.store)).map(item => item.outcome), ["invalid_action", "invalid_action", "invalid_action"]);
  assert.equal(f.rescueCalls.length, 3);
  assert.equal(f.tools.count, 1);
  assert.equal(await exists(f.root, "working/forbidden.txt"), false);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).round), false);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).outside), false);
  f.holder.engine = await restart(f.root, f.engineOptions);
  await f.holder.engine.executeExit("retry");
  assert.equal(f.rescueCalls.length, 3);
});

test("schema 2 a declined missing-round diagnosis makes no progress and is never repeatedly reopened", async t => {
  const f = await fixture(t, () => answer('{"action":"stop"}'), true, {}, 1, 2);
  await damageDerived(f.root, f.blockedCallId, "missing round");
  assert.ok(isPause((await f.holder.engine!.resume()).view, "storage_io"));
  await f.holder.engine!.executeExit("retry");
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 1);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).round), false);
});

test("schema 2 hard request budget withholds expanded diagnosis and keeps the saved side of the checkpoint", async t => {
  const f = await fixture(t, undefined, true, {}, 1, 2);
  await f.holder.engine!.setRequestLimit(1);
  await damageDerived(f.root, f.blockedCallId, "missing outside text");
  assert.ok(isPause((await f.holder.engine!.resume()).view, "hard_budget"));
  assert.equal(f.rescueCalls.length, 0);
  assert.equal(f.tools.count, 1);
  assert.equal(await exists(f.root, toolRoundPaths(f.blockedCallId).outside), false);
});

test("schema 2 local restoration time and its API span are charged once in task and original-stage totals", async t => {
  let milliseconds = Date.UTC(2026, 10, 3), installTime = false, target = "";
  const f = await fixture(t, () => { milliseconds += 100; return answer(REBUILD); }, true, {
    clock: () => new Date(milliseconds),
    store: { beforeWrite: relative => { if (installTime && relative === target) { installTime = false; milliseconds += 200; } } },
  }, 1, 2);
  target = toolRoundPaths(f.blockedCallId).outside;
  await damageDerived(f.root, f.blockedCallId, "missing outside text");
  installTime = true;
  assert.deepEqual((await f.holder.engine!.resume()).view.position?.delivered, [FIRST]);
  const usage = await readUsage(f.holder.engine!.store);
  assert.equal(usage.calls.sent, 3);
  assert.equal(usage.time.activeMs, 300, "the API's 100 ms is not added again inside the 300 ms recovery span");
  assert.deepEqual(usage.tokens, { input: 6, output: 3, callsWithUsage: 3, callsWithoutUsage: 0 });
  assert.equal((await readStageActiveTiming(f.holder.engine!.store, FIRST, new Date(milliseconds).toISOString())).knownMs, 300);
  f.holder.engine = await restart(f.root, f.engineOptions);
  assert.equal((await readUsage(f.holder.engine.store)).time.activeMs, 300);
});

test("schema 2 persistent outside archive failure preserves the damaged bytes and withholds later operations", async t => {
  let armed = false;
  const archive = rescueAttemptPaths(FIRST, 1).badOutside;
  const f = await fixture(t, undefined, true, { store: { beforeWrite: relative => {
    if (armed && relative === archive) throw new Error("Neutral persistent outside archive fault.");
  } } }, 1, 2);
  await damageDerived(f.root, f.blockedCallId, "damaged outside text");
  armed = true;
  assert.ok(isPause((await f.holder.engine!.resume()).view, "storage_io"));
  assert.equal(f.rescueCalls.length, 1);
  assert.equal(f.tools.count, 1);
  assert.equal(await readText(f.root, toolRoundPaths(f.blockedCallId).outside), "Neutral damaged derived outside text.\n");
  assert.deepEqual(await readBytes(f.root, callPaths(f.blockedCallId).answer), f.originalAnswer);
  assert.deepEqual(await readBytes(f.root, toolRoundPaths(f.blockedCallId).op(1)), f.originalOp);
  assert.equal(await exists(f.root, archive), false);
});
