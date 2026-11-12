// Neutral runtime cases. A scripted transport supplies bound terminal facts, never a real model call.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { readUsage } from "../../src/lightweight/budget.js";
import { CallRecords, callPaths } from "../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import { readStageActiveTiming } from "../../src/lightweight/stageTiming.js";
import { readRescueAttempts, RESCUE_POLICY_PATH } from "../../src/lightweight/technicalRescueRecords.js";
import { toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import { OutcomeUnknownError, ProviderFailure, type AuthorNoAnswerEvidence, type ProviderRequest } from "../../src/lightweight/types.js";
import { deferred, ScriptedProvider, waitFor } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { beforeRemoval, copyTask, exists, isPause, newTask, readBytes, readDelivery, readMeta, readState, readText, restart } from "./helpers/taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const answer = () => ({ text: structuredAnswer({ body: "# Neutral delivered body\nNo scientific result is asserted.\n", note: "Neutral note.\n" }), finishReason: "stop", usage: { inputTokens: 2, outputTokens: 1 } });
function evidence(root: string, request: ProviderRequest): AuthorNoAnswerEvidence {
  return { schemaVersion: "cooperative-author-no-answer-v1", code: "SELECTED_MODEL_AT_CAPACITY", taskId: path.basename(root),
    callId: request.callId, stageId: request.stageId, modelId: request.model.id, requestSha256: sha(request.requestText),
    failureSha256: "a".repeat(64), claimSha256: "b".repeat(64), workerId: "/offline/terminal-worker" };
}
const failure = (root: string, request: ProviderRequest, patch: Partial<AuthorNoAnswerEvidence> = {}) => new ProviderFailure("author_no_answer",
  "The bound cooperative text worker ended without an accepted answer; processing and usage may have occurred.", 200,
  { authorNoAnswer: { ...evidence(root, request), ...patch } });
const zeroWaits: EngineOptions = { runtime: { technicalRetryDelaysMs: [0, 0, 0] } };
const elapsed = (from: string, to: string) => Date.parse(to) - Date.parse(from);

test("terminal no-answer automatically recovers through an ordinary scientific call, preserving failure and accounting", async t => {
  const { root } = await newTask(t, { technicalRescue: true });
  let tick = Date.UTC(2026, 10, 3), firstProof: AuthorNoAnswerEvidence | undefined;
  const provider = new ScriptedProvider((request, n) => {
    if (n === 1) { firstProof = evidence(root, request); tick += 100; throw failure(root, request); }
    tick += 200; return answer();
  });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider, clock: () => new Date(tick++) });
  const result = await engine.advance();
  assert.deepEqual(result.view.position?.delivered, [FIRST]); assert.equal(provider.count, 2);
  const [originalId, replacementId] = provider.callIds, original = await readMeta(root, originalId), replacement = await readMeta(root, replacementId);
  assert.equal(original.status, "no_response_confirmed"); assert.equal(original.notSent, undefined);
  assert.deepEqual(original.confirmedFailure?.authorNoAnswer, firstProof); assert.equal(await exists(root, callPaths(originalId).answer), false);
  assert.equal(replacement.technicalRescue, undefined); assert.deepEqual(replacement.transportRecovery, { attempt: 1, blockedCallId: originalId });
  const attempts = await readRescueAttempts(engine.store, FIRST); assert.equal(attempts.length, 1);
  assert.equal(attempts[0].schemaVersion, 3); assert.equal(attempts[0].outcome, "repaired");
  assert.equal(attempts[0].answerSha256, undefined, "No absent original answer hash is invented.");
  const delivery = await readDelivery(root, FIRST); assert.ok(delivery.callIds.includes(replacementId));
  assert.equal(await readText(root, delivery.bodyPath), "# Neutral delivered body\nNo scientific result is asserted.\n");
  assert.match(provider.requests[1].requestText, /no accepted answer/i); assert.match(provider.requests[1].requestText, /unknown/i);
  const usage = await readUsage(engine.store);
  assert.equal(usage.calls.sent, 2); assert.equal(await new CallRecords(engine.store, () => new Date(tick).toISOString()).countSent(), 2);
  assert.equal(usage.tokens.callsWithoutUsage, 1); assert.equal(usage.cost.amount, null);
  const sourceStart = original.history.find(row => row.status === "sent")!.at;
  assert.equal(usage.time.activeMs, elapsed(sourceStart, original.endedAt!) + elapsed(attempts[0].startedAt, attempts[0].endedAt!));
  const timing = await readStageActiveTiming(engine.store, FIRST, new Date(tick).toISOString());
  assert.equal(timing.knownMs, usage.time.activeMs); assert.equal(timing.unmeasured, 0);
});

test("ordinary delivery does not depend on an unrelated optional rescue journal", async t => {
  for (const enabled of [false, true]) for (const beforeSend of [false, true]) {
    const { root } = await newTask(t, { technicalRescue: enabled });
    const corrupt = async () => {
      const directory = path.join(root, "run/technical-rescue", LIGHTWEIGHT_STAGES[1].id);
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(path.join(directory, "01.json"), "{ damaged unrelated optional journal\n");
    };
    if (beforeSend) await corrupt();
    const provider = new ScriptedProvider(async () => { if (!beforeSend) await corrupt(); return answer(); });
    const engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
    assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]); assert.equal(provider.count, 1);
    assert.equal((await readMeta(root, provider.callIds[0])).status, "received");
    assert.equal(await readText(root, "run/technical-rescue/" + LIGHTWEIGHT_STAGES[1].id + "/01.json"), "{ damaged unrelated optional journal\n");
  }
});

test("a model change after replacement preparation is blocked at the final send boundary", async t => {
  const { root } = await newTask(t, { technicalRescue: true }); const holder: { engine?: LightweightEngine } = {}; let armed = true, tick = Date.UTC(2026, 10, 3);
  const provider = new ScriptedProvider(request => { throw failure(root, request); });
  // Every clock observation crosses a millisecond, exposing end/history ordering races.
  const engine = holder.engine = await LightweightEngine.open(root, { ...zeroWaits, provider, clock: () => new Date(tick++), store: {
    beforeWrite: async (relative, mutation) => {
      if (!armed || mutation !== "write" || !relative.endsWith("/meta.json") || provider.count !== 1
        || relative === callPaths(provider.callIds[0]).meta || !await exists(root, "run/technical-rescue/" + FIRST + "/01.json")) return;
      armed = false; await holder.engine!.setModel("late-changed-neutral-model");
    },
  } });
  const result = await engine.advance();
  assert.ok(isPause(result.view, "provider_unavailable"), JSON.stringify({ machine: result.view.machine, armed, providerCount: provider.count })); assert.equal(armed, false); assert.equal(provider.count, 1);
  const records = await readRescueAttempts(engine.store, FIRST);
  assert.equal(records.length, 1); assert.equal(records[0].outcome, "not_sent"); assert.ok(records[0].endedAt);
  assert.equal(records[0].history.at(-1)!.at, records[0].endedAt, "The observed closure uses one timestamp even when every clock read crosses a millisecond.");
  assert.equal((await readMeta(root, records[0].callId)).status, "prepared");
});

test("recovery preparation that exhausts active time cannot dispatch with a stale checked budget", async t => {
  const { root } = await newTask(t, { technicalRescue: true }); let now = Date.UTC(2026, 10, 3), armed = true;
  const provider = new ScriptedProvider(request => { now += 100; throw failure(root, request); });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider, clock: () => new Date(now), store: {
    beforeWrite: async (relative, mutation) => {
      if (!armed || mutation !== "write" || !relative.endsWith("/request.md") || !await exists(root, "run/technical-rescue/" + FIRST + "/01.json")) return;
      armed = false; now += 2_000;
    },
  } });
  await engine.setRunSettings({ timeLimitMs: 1_000, writingReserveTimeMs: 0 });
  assert.ok(isPause((await engine.advance()).view, "hard_budget")); assert.equal(armed, false); assert.equal(provider.count, 1);
  const records = await readRescueAttempts(engine.store, FIRST);
  assert.equal(records.length, 1); assert.equal(records[0].outcome, "not_sent"); assert.ok(records[0].endedAt);
  assert.equal((await readUsage(engine.store)).calls.sent, 1); assert.equal((await readUsage(engine.store)).time.activeMs, 2_100);
  assert.equal((await readMeta(root, records[0].callId)).status, "prepared");
});

for (const policy of [null, 1, 2] as const) test(`saved policy ${String(policy)} does not gain author transport retry permission`, async t => {
  const { root } = await newTask(t, { technicalRescue: policy !== null });
  if (policy !== null) await fs.writeFile(path.join(root, RESCUE_POLICY_PATH), JSON.stringify({ schemaVersion: policy, maxAttempts: 3 }));
  const policyBytes = policy === null ? null : await readBytes(root, RESCUE_POLICY_PATH);
  const provider = new ScriptedProvider(request => { throw failure(root, request); });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
  assert.ok(isPause((await engine.advance()).view, "provider_unavailable")); assert.equal(provider.count, 1);
  assert.deepEqual(await readRescueAttempts(engine.store), []); assert.equal((await readUsage(engine.store)).calls.sent, 1);
  if (policyBytes) assert.deepEqual(await readBytes(root, RESCUE_POLICY_PATH), policyBytes);
  else assert.equal(await exists(root, RESCUE_POLICY_PATH), false);
});

for (const patch of [
  { taskId: "lw-00000000-0000-4000-8000-000000000001" }, { callId: "call-00000000-0000-4000-8000-000000000001" },
  { stageId: "idea_generation" }, { modelId: "foreign" }, { requestSha256: "c".repeat(64) }, { failureSha256: "short" },
] satisfies Partial<AuthorNoAnswerEvidence>[]) test(`unbound no-answer proof does not resend (${Object.keys(patch)[0]})`, async t => {
  const { root } = await newTask(t, { technicalRescue: true });
  const provider = new ScriptedProvider(request => { throw failure(root, request, patch); });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
  assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown")); assert.equal(provider.count, 1);
  assert.deepEqual(await readRescueAttempts(engine.store), []);
});

test("a partial or ordinary unknown failure retains its original bytes and is never promoted to recovery", async t => {
  for (const partial of [false, true]) {
    const { root } = await newTask(t, { technicalRescue: true });
    const provider = new ScriptedProvider(() => { throw partial ? new OutcomeUnknownError("Neutral broken stream", "partial-original") : new Error("Neutral network failure"); });
    const engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
    assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown")); assert.equal(provider.count, 1);
    assert.deepEqual(await readRescueAttempts(engine.store), []);
    if (partial) assert.equal(await readText(root, callPaths(provider.callIds[0]).partial), "partial-original");
  }
});

test("a typed failure cannot erase a partial or conflict with an already accepted answer", async t => {
  for (const accepted of [false, true]) {
    const { root } = await newTask(t, { technicalRescue: true }); const holder: { engine?: LightweightEngine } = {};
    let savedMeta: Buffer | undefined;
    const provider = new ScriptedProvider(async request => {
      if (accepted) {
        const calls = new CallRecords(holder.engine!.store, () => new Date().toISOString());
        await calls.saveAnswer(await readMeta(root, request.callId), answer());
        savedMeta = await readBytes(root, callPaths(request.callId).meta);
      } else await fs.writeFile(path.join(root, callPaths(request.callId).partial), "typed-conflict-partial");
      throw failure(root, request);
    });
    const engine = holder.engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
    assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown")); assert.equal(provider.count, 1);
    assert.deepEqual(await readRescueAttempts(engine.store), []);
    const source = provider.callIds[0];
    if (accepted) {
      assert.deepEqual(await readBytes(root, callPaths(source).meta), savedMeta);
      assert.equal(await readText(root, callPaths(source).answer), answer().text);
    } else assert.equal(await readText(root, callPaths(source).partial), "typed-conflict-partial");
  }
});

test("three ordinary recovery reservations bound four actual failed API attempts", async t => {
  const { root } = await newTask(t, { technicalRescue: true });
  const provider = new ScriptedProvider(request => { throw failure(root, request); });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
  assert.ok(isPause((await engine.advance()).view, "provider_unavailable")); assert.equal(provider.count, 4);
  const records = await readRescueAttempts(engine.store, FIRST);
  assert.deepEqual(records.map(row => [row.attempt, row.outcome]), [[1, "failed_no_answer"], [2, "failed_no_answer"], [3, "failed_no_answer"]]);
  assert.ok(records.every(row => row.endedAt)); assert.equal((await readUsage(engine.store)).calls.sent, 4);
  for (const id of provider.callIds) assert.equal((await readMeta(root, id)).technicalRescue, undefined);
});

test("a replacement's different confirmed HTTP failure counts but does not fork a legacy retry chain", async t => {
  const { root } = await newTask(t, { technicalRescue: true });
  const provider = new ScriptedProvider((request, n) => { throw n === 1 ? failure(root, request) : new ProviderFailure("not_sent", "Neutral real HTTP overload", 503); });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
  assert.ok(isPause((await engine.advance()).view, "provider_unavailable")); assert.equal(provider.count, 2);
  assert.equal((await readUsage(engine.store)).calls.sent, 2); assert.equal((await readRescueAttempts(engine.store, FIRST)).length, 1);
});

for (const changed of ["input", "proof", "model", "policy"] as const) test(`a changed ${changed} during the recovery wait prevents dispatch`, async t => {
  const { root } = await newTask(t, { technicalRescue: true }); const holder: { engine?: LightweightEngine } = {}; let armed = true;
  const provider = new ScriptedProvider(request => { throw failure(root, request); });
  const engine = holder.engine = await LightweightEngine.open(root, { ...zeroWaits, provider, store: {
    beforeWrite: async (relative, mutation) => {
      if (!armed || relative !== "run/activity.jsonl" || mutation !== "append" || !await exists(root, "run/technical-rescue/" + FIRST + "/01.json")) return;
      armed = false;
      if (changed === "input") await fs.appendFile(path.join(root, callPaths(provider.callIds[0]).request), "changed neutral input\n");
      else if (changed === "proof") {
        const original = await readMeta(root, provider.callIds[0]);
        original.confirmedFailure!.authorNoAnswer!.claimSha256 = "f".repeat(64);
        await fs.writeFile(path.join(root, callPaths(original.callId).meta), JSON.stringify(original));
      }
      else if (changed === "model") await holder.engine!.setModel("foreign-neutral-model");
      else await fs.writeFile(path.join(root, RESCUE_POLICY_PATH), JSON.stringify({ schemaVersion: 2, maxAttempts: 3 }));
    },
  } });
  assert.ok(isPause((await engine.advance()).view, "call_outcome_unknown")); assert.equal(provider.count, 1);
  const records = await readRescueAttempts(engine.store, FIRST); assert.equal(records.length, 1); assert.equal(records[0].outcome, "not_sent");
});

test("the request hard budget counts the failed source and blocks another dispatch", async t => {
  const { root } = await newTask(t, { technicalRescue: true });
  const provider = new ScriptedProvider(request => { throw failure(root, request); });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
  await engine.setRequestLimit(1);
  await engine.setRunConfig({ writingReserveRequests: 0 });
  assert.ok(isPause((await engine.advance()).view, "hard_budget")); assert.equal(provider.count, 1);
  assert.equal((await readUsage(engine.store)).calls.sent, 1); assert.deepEqual(await readRescueAttempts(engine.store), []);
});

test("the ordinary replacement honors writing reserve and charges its recovery wait exactly once", async t => {
  const { root } = await newTask(t, { technicalRescue: true }); let now = Date.UTC(2026, 10, 3), armed = true;
  const tools = new ScriptedTools();
  const provider = new ScriptedProvider((request, n) => {
    now += n === 1 ? 100 : 200;
    if (n === 1) throw failure(root, request);
    return answer();
  });
  const engine = await LightweightEngine.open(root, { ...zeroWaits, provider, tools, clock: () => new Date(now), store: {
    beforeWrite: async (relative, mutation) => {
      if (!armed || relative !== "run/activity.jsonl" || mutation !== "append" || !await exists(root, "run/technical-rescue/" + FIRST + "/01.json")) return;
      armed = false; now += 5_000;
    },
  } });
  await engine.setRequestLimit(2); await engine.setRunConfig({ writingReserveRequests: 2 });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]); assert.equal(provider.count, 2);
  const original = await readMeta(root, provider.callIds[0]), replacement = await readMeta(root, provider.callIds[1]);
  assert.ok(original.offeredTools!.length > 0); assert.deepEqual(replacement.offeredTools, []);
  assert.equal(replacement.wrapUp, "budget_reserve"); assert.equal(tools.count, 0);
  const record = (await readRescueAttempts(engine.store, FIRST))[0];
  assert.equal(elapsed(record.startedAt, record.endedAt!), 5_200);
  assert.equal((await readUsage(engine.store)).time.activeMs, 5_300);
  now += 7_000;
  assert.equal((await readUsage(engine.store)).time.activeMs, 5_300);
  assert.equal((await readStageActiveTiming(engine.store, FIRST, new Date(now).toISOString())).knownMs, 5_300);
});

test("three stage reservations survive actual redo and restart without a new automatic allowance", async t => {
  const { root } = await newTask(t, { technicalRescue: true }); let attemptInPass = 0;
  const provider = new ScriptedProvider(request => { if (++attemptInPass === 1) throw failure(root, request); return answer(); });
  let engine = await LightweightEngine.open(root, { ...zeroWaits, provider });
  for (let pass = 0; pass < 3; pass++) {
    attemptInPass = 0; assert.deepEqual((await engine.advance()).view.position?.delivered, [FIRST]);
    assert.equal((await readRescueAttempts(engine.store, FIRST)).length, pass + 1);
    assert.equal((await engine.redoStage(FIRST)).rejection, undefined);
    engine = await restart(root, { ...zeroWaits, provider });
  }
  const oldRecords = await readRescueAttempts(engine.store, FIRST); attemptInPass = 0;
  assert.ok(isPause((await engine.advance()).view, "provider_unavailable")); assert.equal(provider.count, 7);
  assert.deepEqual(await readRescueAttempts(engine.store, FIRST), oldRecords);
  assert.equal((await readUsage(engine.store)).calls.sent, 7);
});

for (const command of ["pause", "stop"] as const) test(`${command} during the recovery wait prevents a replacement`, async t => {
  const { root } = await newTask(t, { technicalRescue: true }); const holder: { engine?: LightweightEngine } = {}; let armed = true;
  const provider = new ScriptedProvider(request => { throw failure(root, request); });
  const engine = holder.engine = await LightweightEngine.open(root, { provider, runtime: { technicalRetryDelaysMs: [5, 5, 5] }, store: {
    beforeWrite: async (relative, mutation) => {
      if (!armed || relative !== "run/activity.jsonl" || mutation !== "append" || !await exists(root, "run/technical-rescue/" + FIRST + "/01.json")) return;
      armed = false; await holder.engine![command]();
    },
  } });
  const result = await engine.advance(); assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: command === "pause" ? "user_paused" : "user_stopped" });
  assert.equal(provider.count, 1); const attempts = await readRescueAttempts(engine.store, FIRST);
  assert.equal(attempts.length, 1); assert.equal(attempts[0].outcome, "not_sent"); assert.ok(attempts[0].endedAt);
  const before = await readUsage(engine.store); await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal((await readUsage(engine.store)).time.activeMs, before.time.activeMs, "User-paused time is not counted after the recorded end.");
});

test("restart in a held recovery wait does not dispatch a replacement or invent an end", async t => {
  const { root } = await newTask(t, { technicalRescue: true }); const release = deferred<void>(); let held = false;
  const provider = new ScriptedProvider((request, n) => { if (n === 1) throw failure(root, request); return answer(); });
  const engine = await LightweightEngine.open(root, { provider, runtime: { technicalRetryDelaysMs: [1, 1, 1] }, store: {
    beforeWrite: async (relative, mutation) => {
      if (!held && relative === "run/activity.jsonl" && mutation === "append" && await exists(root, "run/technical-rescue/" + FIRST + "/01.json")) { held = true; await release.promise; }
    },
  } });
  const running = engine.advance(); beforeRemoval(root, async () => { release.resolve(); await running; });
  await waitFor(() => held); const copy = await copyTask(t, { root });
  // Retain the pre-crash bytes, then release the live fixture's process lock.
  // Its later observed end cannot change this independent snapshot.
  await engine.stop(); release.resolve(); await running;
  const retryProvider = new ScriptedProvider();
  const reopened = await restart(copy, { ...zeroWaits, provider: retryProvider });
  const state = await readState(copy); assert.equal(state.machine.kind, "technical_pause");
  assert.equal(retryProvider.count, 0); const attempts = await readRescueAttempts(reopened.store, FIRST);
  assert.equal(attempts.length, 1); assert.equal(attempts[0].outcome, "interrupted"); assert.equal(attempts[0].endedAt, undefined);
  assert.equal((await readUsage(reopened.store)).time.activeMs, null);
});

test("derived-record and ordinary transport repairs use the same stage sequence without replaying a completed tool", async t => {
  const { root } = await newTask(t, { technicalRescue: true }); const holder: { engine?: LightweightEngine } = {}; let paused = false, authorCalls = 0;
  const provider = new ScriptedProvider(async request => {
    const meta = await readMeta(root, request.callId);
    if (meta.technicalRescue) return { text: '{"action":"rebuild_tool_round_from_saved_answer"}', finishReason: "stop" };
    authorCalls++;
    if (authorCalls === 1) return { text: toolBlock([{ tool: "list_files" }, { tool: "read_file", path: "sources/neutral.txt" }]), finishReason: "stop" };
    if (authorCalls === 2) throw failure(root, request);
    return answer();
  });
  const tools = new ScriptedTools(async op => { if (!paused && op.position === 1) { paused = true; await holder.engine!.pause(); } return { outcome: "completed", summary: "Neutral actual saved operation", output: "neutral\n" }; });
  const engine = holder.engine = await LightweightEngine.open(root, { ...zeroWaits, provider, tools });
  assert.deepEqual((await engine.advance()).view.machine, { kind: "waiting_user", reason: "user_paused" });
  const blocked = provider.callIds[0], firstOp = await readBytes(root, toolRoundPaths(blocked).op(1)), raw = await readBytes(root, callPaths(blocked).answer);
  await fs.writeFile(path.join(root, toolRoundPaths(blocked).round), "{ neutral damaged derived round\n");
  assert.deepEqual((await engine.resume()).view.position?.delivered, [FIRST]);
  const records = await readRescueAttempts(engine.store, FIRST);
  assert.deepEqual(records.map(row => [row.attempt, row.schemaVersion, row.outcome]), [[1, 2, "repaired"], [2, 3, "repaired"]]);
  assert.deepEqual(await readBytes(root, toolRoundPaths(blocked).op(1)), firstOp); assert.deepEqual(await readBytes(root, callPaths(blocked).answer), raw);
  assert.deepEqual(tools.operations.map(op => op.position), [1, 2]); assert.equal(provider.count, 4);
  const delivered = await readDelivery(root, FIRST); assert.ok(!delivered.callIds.includes(provider.callIds[1]), "Auxiliary JSON diagnosis never enters the scientific answer chain.");
});
