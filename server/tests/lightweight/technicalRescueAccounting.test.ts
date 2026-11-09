// Neutral task-local journal and accounting boundaries; no providers, programs or scientific payloads.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { budgetStatus, readUsage, type ModelPricesReading } from "../../src/lightweight/budget.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { resetStageRoundsForRedo } from "../../src/lightweight/rounds.js";
import { readStageActiveTiming } from "../../src/lightweight/stageTiming.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { beginRescueAttempt, readRescueAttempts, readRescuePolicy, rescueAttemptPaths, RESCUE_POLICY, RESCUE_POLICY_PATH, updateRescueAttempt, type DerivedRescueAttempt } from "../../src/lightweight/technicalRescueRecords.js";
import { toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import type { CallMeta, ControlFile } from "../../src/lightweight/types.js";

const taskId = "lw-00000000-0000-4000-8000-000000000001";
const stage = "literature_survey";
const iso = (seconds: number) => new Date(Date.UTC(2026, 10, 2) + seconds * 1000).toISOString();
const id = (n: number) => `call-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const prices: ModelPricesReading = { currency: "USD", prices: new Map([["offline", { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 }]]), problems: [] };
const input = (n: number, at = n * 100) => ({ stageId: stage, blockedCallId: id(1), callId: id(n + 10), answerSha256: "a".repeat(64), badRoundSha256: "b".repeat(64), sourceBinding: "c".repeat(64), detail: "Original derived round is damaged.", at: iso(at) } as const);
async function fixture(t: TestContext, enabled = true) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "ap-rescue-accounting-"));
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const store = new FileRunStore(path.join(parent, taskId));
  await store.writeJson("task.json", { taskId, flowId: "neutral-test" });
  if (enabled) await store.writeJson(RESCUE_POLICY_PATH, RESCUE_POLICY);
  return store;
}
async function begin(store: FileRunStore, n = 1, at = 30) { const attempt = await beginRescueAttempt(store, input(n, at)); assert(attempt); return attempt; }
async function close(store: FileRunStore, attempt: DerivedRescueAttempt, at: number) {
  return updateRescueAttempt(store, attempt, { outcome: "not_sent", at: iso(at), endedAt: iso(at), detail: "Withheld before transport." });
}
function meta(n: number, from: number, to: number | undefined, rescue?: DerivedRescueAttempt, extra: Partial<CallMeta> = {}): CallMeta {
  return { schemaVersion: 1, callId: id(n), stageId: stage, channel: "api", model: { id: "offline" }, author: { kind: "api", declared: false }, requestShape: "full", preparedAt: iso(from - 1),
    status: to === undefined ? "sent" : "received", history: [{ status: "prepared", at: iso(from - 1) }, { status: "sent", at: iso(from) }, ...(to === undefined ? [] : [{ status: "received" as const, at: iso(to) }])],
    definitionVersion: "test", definitionContentSha256: "d".repeat(64), releaseFingerprint: "e".repeat(64),
    ...(to === undefined ? {} : { endedAt: iso(to), receipt: { finishReason: "stop", receivedAt: iso(to), usage: { inputTokens: 1, outputTokens: 2 } } }),
    ...(rescue ? { technicalRescue: { attempt: rescue.attempt, blockedCallId: rescue.blockedCallId } } : {}), ...extra };
}
async function put(store: FileRunStore, value: CallMeta) { await store.writeJson(callPaths(value.callId).meta, value); }
async function ordinary(store: FileRunStore) {
  await put(store, meta(1, 10, 20));
  await store.writeJson(toolRoundPaths(id(1)).op(1), { schemaVersion: 1, callId: id(1), opId: `${id(1)}-op-01`, stageId: stage, position: 1,
    tool: "read_file", params: {}, status: "result_saved", history: [{ status: "prepared", at: iso(19) }, { status: "running", at: iso(20) }, { status: "result_saved", at: iso(25) }],
    endedAt: iso(25), result: { outcome: "ok", summary: "neutral" } });
}
async function received(store: FileRunStore, attempt: DerivedRescueAttempt, at = 50) {
  await put(store, meta(Number(attempt.callId.slice(-12)), 40, at, attempt));
  return updateRescueAttempt(store, attempt, { outcome: "received", at: iso(at) });
}

test("absent policy preserves the old path: no reservation, no writes, no invented identity or usage", async t => {
  const store = await fixture(t, false), writes: string[] = [];
  const readonly = new FileRunStore(store.root, { beforeWrite: file => { writes.push(file); throw new Error("read only"); } });
  assert.equal(await readRescuePolicy(readonly), null);
  assert.equal(await beginRescueAttempt(readonly, input(1)), null);
  assert.deepEqual(await readRescueAttempts(readonly), []);
  assert.deepEqual(writes, []);
  assert.equal((await readUsage(readonly)).time.activeMs, 0);
});

test("policy accepts only the explicit fixed three-attempt schema", async t => {
  const store = await fixture(t);
  assert.deepEqual(await readRescuePolicy(store), RESCUE_POLICY);
  await store.writeJson(RESCUE_POLICY_PATH, { schemaVersion: 1, maxAttempts: 3 });
  assert.deepEqual(await readRescuePolicy(store), { schemaVersion: 1, maxAttempts: 3 });
  for (const invalid of [{ schemaVersion: 1, maxAttempts: 4 }, { schemaVersion: 4, maxAttempts: 3 }, { schemaVersion: "2", maxAttempts: 3 }, { ...RESCUE_POLICY, enabled: true }, []]) {
    await store.writeJson(RESCUE_POLICY_PATH, invalid);
    await assert.rejects(readRescuePolicy(store), StorageIoError);
  }
});

test("schema 2 snapshots bind canonical targets and actual absence while schema 1 never gains expanded reservations", async t => {
  const store = await fixture(t);
  const { badRoundSha256: _badRoundSha256, ...source } = input(1);
  void _badRoundSha256;
  const derivedFiles = [{ kind: "round" as const, sha256: "b".repeat(64), repair: false }, { kind: "outside" as const, sha256: null, repair: true }];
  const attempt = await beginRescueAttempt(store, { ...source, derivedFiles });
  assert(attempt);
  assert.equal(attempt.schemaVersion, 2);
  assert.equal(attempt.badRoundSha256, undefined);
  const file = rescueAttemptPaths(stage, 1).record;
  for (const bad of [
    { ...attempt, derivedFiles: [{ ...derivedFiles[0], kind: "elsewhere" }, derivedFiles[1]] },
    { ...attempt, derivedFiles: [derivedFiles[1], derivedFiles[0]] },
    { ...attempt, derivedFiles: [derivedFiles[0], { ...derivedFiles[1], path: "outside/the/task" }] },
    { ...attempt, derivedFiles: [derivedFiles[0], { ...derivedFiles[1], repair: false }] },
    { ...attempt, badRoundSha256: "b".repeat(64) },
    { ...attempt, preservedOutsidePath: rescueAttemptPaths(stage, 1).badOutside },
  ]) {
    await store.writeJson(file, bad);
    await assert.rejects(readRescueAttempts(store), StorageIoError);
  }
  await store.writeJson(file, attempt);
  assert.deepEqual(await readRescueAttempts(new FileRunStore(store.root)), [attempt]);
  await store.writeJson(RESCUE_POLICY_PATH, { schemaVersion: 1, maxAttempts: 3 });
  await assert.rejects(beginRescueAttempt(store, { ...source, callId: id(99), derivedFiles }), /does not authorize expanded/);
});

test("three durable reservations survive restart and redo without refund; stages have independent cumulative quotas", async t => {
  const store = await fixture(t);
  for (let n = 1; n <= 3; n++) await close(store, await begin(store, n, n * 100), n * 100 + 1);
  const before = await readRescueAttempts(store);
  assert.deepEqual(before.map(a => a.attempt), [1, 2, 3]);
  assert(before.every(a => a.history[0].detail === input(1).detail));
  await resetStageRoundsForRedo(store, stage, "neutral-redo", iso(400));
  const restarted = new FileRunStore(store.root);
  assert.deepEqual(await readRescueAttempts(restarted), before);
  assert.equal(await beginRescueAttempt(restarted, input(4, 500)), null);
  const other = await beginRescueAttempt(restarted, { ...input(4, 500), stageId: "idea_generation" });
  assert.equal(other?.attempt, 1);
});

test("reservation identity is idempotent, changed bindings and stale journal updates fail closed", async t => {
  const store = await fixture(t), attempt = await begin(store);
  assert.deepEqual(await beginRescueAttempt(store, input(1, 30)), attempt);
  await assert.rejects(beginRescueAttempt(store, { ...input(1, 30), sourceBinding: "f".repeat(64) }), StorageIoError);
  const next = await updateRescueAttempt(store, attempt, { outcome: "received", at: iso(40), action: "rebuild_tool_round", preservedRoundPath: rescueAttemptPaths(stage, 1).badRound });
  await assert.rejects(updateRescueAttempt(store, attempt, { outcome: "received", at: iso(41) }), StorageIoError);
  await assert.rejects(updateRescueAttempt(store, next, { outcome: "received", at: iso(41), preservedRoundPath: "calls/elsewhere/tool-round.json" }), StorageIoError);
  await store.writeJson("task.json", { taskId: "lw-00000000-0000-4000-8000-000000000002" });
  await assert.rejects(readRescueAttempts(store), StorageIoError);
});

test("damaged identities, histories and gaps never reset or reinterpret the quota", async t => {
  const store = await fixture(t), first = await close(store, await begin(store, 1, 100), 101);
  const file = rescueAttemptPaths(stage, 1).record;
  for (const bad of [{ ...first, taskId: "other" }, { ...first, stageId: "idea_generation" }, { ...first, answerSha256: "short" },
    { ...first, outcome: "repaired" }, { ...first, extra: true }, { ...first, history: [{ ...first.history[0], outcome: "repaired" }, first.history[1]] },
    { ...first, history: [first.history[0], { ...first.history[1], at: iso(99) }] }]) {
    await store.writeJson(file, bad);
    await assert.rejects(readRescueAttempts(store), StorageIoError);
  }
  await store.writeJson(file, first);
  await close(store, await begin(store, 2, 200), 201);
  await fs.unlink(path.join(store.root, file));
  await assert.rejects(readRescueAttempts(store), /missing reservation/);
});

test("unfinished and unknown attempts block another call and retain their missing actual end across restart", async t => {
  const store = await fixture(t), attempt = await begin(store);
  await assert.rejects(beginRescueAttempt(store, input(2, 100)), /needs reconciliation/);
  const unknown = await updateRescueAttempt(store, attempt, { outcome: "unknown", at: iso(40), detail: "Actual request result is unknown." });
  const before = await fs.readFile(path.join(store.root, rescueAttemptPaths(stage, 1).record));
  const restarted = new FileRunStore(store.root);
  assert.deepEqual(await readRescueAttempts(restarted), [unknown]);
  assert.equal(unknown.endedAt, undefined);
  await assert.rejects(beginRescueAttempt(restarted, input(2, 100)), /needs reconciliation/);
  assert.deepEqual(await fs.readFile(path.join(store.root, rescueAttemptPaths(stage, 1).record)), before);
});

test("rescue API uses ordinary request/token/cost totals; only local overhead is added and each hard budget reaches exactly", async t => {
  const store = await fixture(t); await ordinary(store);
  const baseline = await readUsage(store, prices);
  assert.equal(baseline.time.activeMs, 15_000);
  let attempt = await begin(store); attempt = await received(store, attempt);
  await updateRescueAttempt(store, attempt, { outcome: "repaired", at: iso(60), endedAt: iso(60) });
  const usage = await readUsage(store, prices);
  assert.equal(usage.calls.sent, 2); assert.equal(usage.cost.amount, 10); assert.deepEqual(usage.tokens, { input: 2, output: 4, callsWithUsage: 2, callsWithoutUsage: 0 });
  assert.equal(usage.time.activeMs, 45_000, "ordinary API10+tool5, rescue API10+local20");
  const control = { requestLimit: 2, costLimit: 10, timeLimitMs: 45_000, writingReserveRequests: null, writingReserveCost: null, writingReserveTimeMs: null, costCurrency: "USD", writingReserveCostCurrency: "USD" } satisfies Pick<ControlFile, "requestLimit" | "costLimit" | "timeLimitMs" | "writingReserveRequests" | "writingReserveCost" | "writingReserveTimeMs" | "costCurrency" | "writingReserveCostCurrency">;
  const status = budgetStatus({ control, usage, stageId: stage, releaseStages: [], at: iso(60) });
  assert.deepEqual([status.requests.reached, status.cost.reached, status.time.reached], [true, true, true]);
  const timing = await readStageActiveTiming(store, stage, iso(100));
  assert.deepEqual([timing.knownMs, timing.unmeasured, timing.running], [45_000, 0, false]);
});

test("stage display unions a rescue with overlapping API/tool spans; original budget remains additive", async t => {
  const store = await fixture(t); await ordinary(store);
  let attempt = await begin(store); attempt = await received(store, attempt);
  await updateRescueAttempt(store, attempt, { outcome: "repaired", at: iso(60), endedAt: iso(60) });
  const op = toolRoundPaths(id(1)).op(2);
  await store.writeJson(op, { schemaVersion: 1, callId: id(1), opId: `${id(1)}-op-02`, stageId: stage, position: 2, tool: "read_file", params: {}, status: "result_saved",
    history: [{ status: "running", at: iso(32) }], endedAt: iso(58), result: { outcome: "ok", summary: "overlap" } });
  assert.equal((await readStageActiveTiming(store, stage, iso(100))).knownMs, 45_000);
  assert.equal((await readUsage(store, prices)).time.activeMs, 71_000, "existing operation sums are unchanged; no extra rescue API duration");
});

test("pre-send live local work reaches the time budget, while an unowned/restarted tail remains unknown", async t => {
  const store = await fixture(t); await ordinary(store);
  const attempt = await begin(store);
  const live = { rescueCallId: attempt.callId, at: iso(35) };
  assert.equal((await readUsage(store, prices, live)).time.activeMs, 20_000);
  const noOwner = await readUsage(store, prices);
  assert.equal(noOwner.time.activeMs, null); assert.equal(noOwner.time.knownMs, 15_000);
  assert.equal((await readUsage(store, prices, { ...live, rescueCallId: id(999) })).time.activeMs, null);
  const active = await readStageActiveTiming(store, stage, iso(35), { rescueCallId: attempt.callId });
  assert.deepEqual([active.knownMs, active.running, active.unmeasured], [20_000, true, 0]);
  const restarted = await readStageActiveTiming(store, stage, iso(100));
  assert.deepEqual([restarted.knownMs, restarted.running, restarted.unmeasured], [15_000, false, 1]);
  assert.equal((await readRescueAttempts(store))[0].endedAt, undefined);
});

test("API-complete live verification counts its local tail once; missing owner or actual API end never fabricates closure", async t => {
  const store = await fixture(t); await ordinary(store);
  let attempt = await begin(store); attempt = await received(store, attempt);
  assert.equal((await readUsage(store, prices, { rescueCallId: attempt.callId, at: iso(60) })).time.activeMs, 45_000);
  assert.equal((await readUsage(store, prices)).time.activeMs, null);
  const final = await updateRescueAttempt(store, attempt, { outcome: "repaired", at: iso(60), endedAt: iso(60) });
  const call = meta(11, 40, 50, final); delete call.endedAt; await put(store, call);
  const usage = await readUsage(store, prices);
  assert.equal(usage.time.activeMs, null); assert.equal(usage.time.knownMs, 15_000);
  assert((await readStageActiveTiming(store, stage, iso(100))).unmeasured > 0);
});

test("mismatched auxiliary identities and late API spans make rescue overhead unknown without erasing ordinary usage", async t => {
  const store = await fixture(t); await ordinary(store);
  let attempt = await begin(store); attempt = await received(store, attempt);
  await updateRescueAttempt(store, attempt, { outcome: "repaired", at: iso(60), endedAt: iso(60) });
  for (const wrong of [meta(11, 40, 50, attempt, { technicalRescue: { attempt: 2, blockedCallId: id(1) } }), meta(11, 40, 70, attempt)]) {
    await put(store, wrong);
    const usage = await readUsage(store, prices);
    assert.equal(usage.time.activeMs, null); assert(usage.time.knownMs >= 25_000);
  }
});

test("a late receipt preserves the actual stop end and keeps later unmeasured local repair honest", async t => {
  const store = await fixture(t); await ordinary(store);
  let attempt = await begin(store);
  await put(store, meta(11, 40, 50, attempt, { status: "unknown" }));
  attempt = await updateRescueAttempt(store, attempt, { outcome: "unknown", at: iso(55), endedAt: iso(55) });
  assert.equal((await readUsage(store, prices)).time.activeMs, 40_000, "the observed original span is known even when the answer outcome is unknown");
  await put(store, meta(11, 40, 50, attempt));
  attempt = await updateRescueAttempt(store, attempt, { outcome: "received", at: iso(100) });
  attempt = await updateRescueAttempt(store, attempt, { outcome: "repaired", at: iso(110) });
  assert.equal(attempt.endedAt, iso(55), "a restart/late answer never supplies a replacement end");
  const usage = await readUsage(store, prices);
  assert.equal(usage.time.knownMs, 40_000); assert.equal(usage.time.activeMs, null);
  assert(usage.time.reasons.some(reason => reason.includes("later local recovery")));
  const timing = await readStageActiveTiming(store, stage, iso(200));
  assert.equal(timing.knownMs, 40_000); assert.equal(timing.running, false); assert.equal(timing.unmeasured, 1);
  assert(timing.reasons[0].includes("later local recovery"));
});
