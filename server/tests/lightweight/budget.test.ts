// M12a part B (implementation plan M12a item 2; charter 9.2; design decisions D8-D16, D19, D20): the budget and its usage.
// Pure functions of budget.ts on constructed records (usage from the call and tool-operation records only; what is not known is
// not applied and says why; the writing reserve divided among the writing stages and released by the run's position, never a
// limit on a stage; the values a request states), then the engine: the writing reserve of each budget item triggers a wrap-up,
// a released part offers tools again, and a continuation of a budget_reserve wrap-up gives the figures recorded with its first
// request. The hard budget of each item and exit adjust_budget are in pauseExits.test.ts. Clocks are injected (no real waits).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  amountText, budgetStatus, callCost, excludedItems, hardBudgetDetail, parseModelPrices, reachedItems, readModelPrices, readUsage, remainingOf, reserveAt, reserveParts, unrecordedReserveDetail,
  type ModelPricesReading, type TaskUsage,
} from "../../src/lightweight/budget.js";
import { callPaths, CallRecords, type InputInventory } from "../../src/lightweight/calls.js";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { RUNTIME_DEFAULTS } from "../../src/lightweight/runtimeDefaults.js";
import { LIGHTWEIGHT_STAGES, stageLabel, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore, StorageIoError } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import type { CallMeta, ControlFile } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, exists, isPause, newTask, readJson, readJsonLines, readMeta, restart, tempDirectory } from "./helpers/taskFixture.js";

const RELEASE = RUNTIME_DEFAULTS.budget.reserveReleaseStages;
const [MD, MR, JFR, FR] = RELEASE;
const ES: StageId = "evidence_synthesis";
// The cost values are kept with the currency the prices named as they were given (M12a review fix batch 2): USD here, as every usage below.
const NO_BUDGET: Pick<ControlFile, "requestLimit" | "costLimit" | "timeLimitMs" | "writingReserveRequests" | "writingReserveCost" | "writingReserveTimeMs" | "costCurrency" | "writingReserveCostCurrency"> = {
  requestLimit: null, costLimit: null, timeLimitMs: null, writingReserveRequests: null, writingReserveCost: null, writingReserveTimeMs: null, costCurrency: "USD", writingReserveCostCurrency: "USD",
};
const T0 = Date.parse("2026-10-02T10:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();
const id = (n: number) => `call-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const PRICES: ModelPricesReading = { currency: "USD", prices: new Map([["priced-model", { inputPerMillionTokens: 1_000_000, outputPerMillionTokens: 2_000_000 }]]), problems: [] };

function usageOf(partial: { sent?: number; cost?: number | null; costKnown?: number; costReasons?: string[]; time?: number | null; timeKnown?: number; timeReasons?: string[]; manual?: number }): TaskUsage {
  return {
    calls: { records: partial.sent ?? 0, sent: partial.sent ?? 0, notSent: 0, byChannel: { api: partial.sent ?? 0, manual: 0 }, unreadable: [] },
    tokens: { input: 0, output: 0, callsWithUsage: 0, callsWithoutUsage: 0 },
    cost: { amount: partial.cost === undefined ? 0 : partial.cost, knownAmount: partial.costKnown ?? partial.cost ?? 0, currency: "USD", apiCalls: partial.sent ?? 0, manualCalls: partial.manual ?? 0, reasons: partial.costReasons ?? [] },
    time: { activeMs: partial.time === undefined ? 0 : partial.time, knownMs: partial.timeKnown ?? partial.time ?? 0, reasons: partial.timeReasons ?? [], unmeasured: partial.timeReasons?.length ?? 0, manualWaitMs: 0 },
  };
}

test("the writing reserve is divided equally among the writing stages: whole numbers give the remainder to the later stages, a cost is split exactly (decision D8)", () => {
  assert.deepEqual(reserveParts(6, 4, true), [1, 1, 2, 2]);
  assert.deepEqual(reserveParts(3, 4, true), [0, 1, 1, 1]);
  assert.deepEqual(reserveParts(8, 4, true), [2, 2, 2, 2]);
  assert.deepEqual(reserveParts(0, 4, true), [0, 0, 0, 0]);
  assert.deepEqual(reserveParts(150_001, 4, true), [37_500, 37_500, 37_500, 37_501]);
  for (const total of [1, 0.3, 2.5, 1e-7]) {
    const parts = reserveParts(total, 4, false);
    assert.equal(parts.length, 4);
    assert.equal(parts.reduce((sum, part) => sum + part, 0), total, `the parts of ${total} add up to it`);
  }
  assert.deepEqual(RELEASE, ["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"], "the definition's release stages (decision D19)");
});

test("acceptance A1: the reserve is released as each writing stage begins, derived from the position only: before Manuscript Draft all is kept; at the Final Report and at flow completion nothing; a redo back to Manuscript Review keeps Journal-Fit Review and the Final Report again; a linked run from Manuscript Review starts with Manuscript Draft released", () => {
  const held = (stageId: StageId | null) => reserveAt(8, true, RELEASE, stageId).held;
  assert.deepEqual([ES, MD, MR, JFR, FR, null].map(held), [8, 6, 4, 2, 0, 0], "stages 21, 22, 23, 24, 25 and flow completion");
  assert.equal(held(LIGHTWEIGHT_STAGES[0].id), 8);
  // A redo that steps back from the Final Report to Manuscript Review: the position is Manuscript Review again, so its later parts are kept again.
  assert.equal(held(FR), 0);
  assert.equal(held(MR), 4, "JFR and FR are kept again: nothing records a release");
  assert.deepEqual(reserveAt(8, true, RELEASE, MR).items.map(item => [item.stageId, item.released]), [[MD, true], [MR, true], [JFR, false], [FR, false]],
    "a linked run whose first stage is Manuscript Review (its position) has Manuscript Draft's part released");
  assert.deepEqual(reserveAt(null, true, RELEASE, ES), { total: null, held: 0, items: [] });
});

test("a released part is never a limit on its stage (charter 11: no per-stage allotment): a writing stage may use whatever is not kept for the stages after it; the Final Report keeps nothing back", () => {
  const status = (stageId: StageId, sent: number) => budgetStatus({ control: { ...NO_BUDGET, requestLimit: 20, writingReserveRequests: 8 }, usage: usageOf({ sent }), stageId, releaseStages: RELEASE, at: at(0) });
  // At Manuscript Draft (its part of 2 released, 6 kept): 13 sent leaves 7, not below 6; Manuscript Draft has used far more than its part.
  assert.equal(status(MD, 13).requests.belowReserve, false);
  assert.equal(status(MD, 14).requests.belowReserve, false, "6 remain, 6 kept: not below");
  assert.equal(status(MD, 15).requests.belowReserve, true);
  assert.equal(status(FR, 19).requests.belowReserve, false, "the Final Report keeps nothing back");
  assert.equal(status(FR, 19).requests.reached, false);
  assert.equal(status(FR, 20).requests.reached, true);
  assert.equal(status(ES, 12).requests.belowReserve, false, "8 remain, 8 kept");
  assert.equal(status(ES, 13).requests.belowReserve, true);
});

/** A minimal call record this engine could have written. */
function callMeta(n: number, patch: Partial<CallMeta> & { status: CallMeta["status"] }, history: [CallMeta["status"], number][]): CallMeta {
  return { schemaVersion: 1, callId: id(n), stageId: "reference_intake", channel: "api", model: { id: "priced-model" }, author: { kind: "api", declared: false }, requestShape: "full",
    preparedAt: at(0), definitionVersion: "0.0.1", definitionContentSha256: "a".repeat(64), releaseFingerprint: "1".repeat(64),
    history: history.map(([status, ms]) => ({ status, at: at(ms) })), ...patch };
}

async function storeWith(t: TestContext, metas: (CallMeta | { callId: string; raw: string })[], ops: { callId: string; position: number; op: Partial<ToolOpRecord> }[] = []): Promise<FileRunStore> {
  const root = path.join(await tempDirectory(t), "lw-00000000-0000-4000-8000-000000000000");
  const store = new FileRunStore(root);
  for (const meta of metas) {
    if ("raw" in meta) await store.writeText(callPaths(meta.callId).meta, meta.raw);
    else await store.writeJson(callPaths(meta.callId).meta, meta);
  }
  for (const item of ops) await store.writeJson(toolRoundPaths(item.callId).op(item.position), { schemaVersion: 1, opId: `${item.callId}-op-0${item.position}`, callId: item.callId, stageId: "reference_intake",
    position: item.position, tool: "list_files", params: {}, status: "result_saved", history: [], result: { outcome: "completed", summary: "listed" }, ...item.op });
  return store;
}

test("usage from the call and tool-operation records only (decisions D10-D12, D14): requests as countSent; tokens only where both counts are given; cost at the prices declared now, manual calls apart; active time from the ends the engine saw; what is not known is named with its calls", async t => {
  const received = callMeta(1, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens: 3, outputTokens: 1 }, receivedAt: at(5_000) }, endedAt: at(5_000) },
    [["prepared", 0], ["sent", 1_000], ["received", 5_000]]);
  const manual = callMeta(2, { status: "received", channel: "manual", receipt: { finishReason: "manual", receivedAt: at(900_000) } }, [["prepared", 0], ["sent", 1_000], ["received", 900_000]]);
  const withheld = callMeta(3, { status: "no_response_confirmed", notSent: true, confirmedFailure: { kind: "withheld" } }, [["prepared", 0], ["sent", 1_000], ["no_response_confirmed", 1_000]]);
  const notProcessed = callMeta(4, { status: "no_response_confirmed", confirmedFailure: { kind: "not_sent", httpStatus: 429 }, endedAt: at(3_000) }, [["prepared", 0], ["sent", 1_000], ["no_response_confirmed", 3_000]]);
  const prepared = callMeta(5, { status: "prepared" }, [["prepared", 0]]);
  const store = await storeWith(t, [received, manual, withheld, notProcessed, prepared],
    [{ callId: id(1), position: 1, op: { history: [{ status: "prepared", at: at(5_000) }, { status: "running", at: at(6_000) }, { status: "result_saved", at: at(16_000) }], endedAt: at(16_000) } }]);
  // An estimate in the inventory never enters usage (charter 9.2).
  await store.writeJson(callPaths(id(1)).inputs, { schemaVersion: 1, callId: id(1), stageId: "reference_intake", requestShape: "full", entries: [],
    limitWalk: { modelId: "priced-model", declaredInputTokens: 10, estimatedTokens: 99_999, steps: [], stillOver: true } } satisfies InputInventory);
  const usage = await readUsage(store, PRICES);
  assert.equal(usage.calls.sent, await new CallRecords(store, () => at(0)).countSent(), "requests are counted as countSent counts them");
  assert.deepEqual(usage.calls, { records: 5, sent: 2, notSent: 1, byChannel: { api: 1, manual: 1 }, unreadable: [] });
  assert.deepEqual(usage.tokens, { input: 3, output: 1, callsWithUsage: 1, callsWithoutUsage: 1 }, "the estimate of 99999 tokens is not usage");
  assert.deepEqual([usage.cost.amount, usage.cost.currency, usage.cost.apiCalls, usage.cost.manualCalls, usage.cost.reasons], [5, "USD", 1, 1, []],
    "3 input tokens at 1 per token and 1 output token at 2; the manual call has no API charge recorded, and does not make the cost unknown");
  assert.deepEqual([usage.time.activeMs, usage.time.reasons], [4_000 + 2_000 + 10_000, []], "the API call, the request not processed and the tool operation; the manual wait and calls never sent are not counted");
  assert.deepEqual([usage.time.unmeasured, usage.time.manualWaitMs], [0, 900_000 - 1_000], "the manual wait is shown apart (M12a part B2), never active time");
  // D14: computed at the prices declared now.
  assert.equal((await readUsage(store, { ...PRICES, prices: new Map([["priced-model", { inputPerMillionTokens: 0, outputPerMillionTokens: 1_000_000 }]]) })).cost.amount, 1);
});

test("decision D11: a call or operation whose usage, price or end is not known makes that item unknown, with every reason and the calls it concerns; an unreadable record counts as sent and makes cost and time unknown", async t => {
  const noUsage = callMeta(1, { status: "received", receipt: { finishReason: "stop", receivedAt: at(2_000) }, endedAt: at(2_000) }, [["prepared", 0], ["sent", 1_000], ["received", 2_000]]);
  const unpriced = callMeta(2, { status: "received", model: { id: "other-model" }, receipt: { finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 }, receivedAt: at(2_000) }, endedAt: at(2_000) },
    [["prepared", 0], ["sent", 1_000], ["received", 2_000]]);
  const afterRestart = callMeta(3, { status: "unknown", outcomeDetail: "The engine restarted after this call was sent and before an answer was saved. It is not sent again automatically." },
    [["prepared", 0], ["sent", 1_000], ["unknown", 9_000_000]]);
  const clockBack = callMeta(4, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 }, receivedAt: at(500) }, endedAt: at(500) },
    [["prepared", 0], ["sent", 1_000], ["received", 500]]);
  const store = await storeWith(t, [noUsage, unpriced, afterRestart, clockBack, { callId: id(5), raw: "{ torn" }], [
    { callId: id(1), position: 1, op: { history: [{ status: "running", at: at(1_000) }, { status: "result_saved", at: at(99_000_000) }] } },
    { callId: id(1), position: 2, op: { status: "running", history: [{ status: "running", at: at(1_000) }] } },
  ]);
  await store.writeText(toolRoundPaths(id(2)).op(1), "not json");
  const usage = await readUsage(store, PRICES);
  assert.equal(usage.calls.sent, 5, "the unreadable record is counted as sent (the budget errs on the safe side)");
  assert.deepEqual(usage.calls.unreadable, [id(5)]);
  assert.equal(usage.cost.amount, null);
  assert.equal(usage.cost.knownAmount, 3, "the known part (call 4) is kept and shown as such");
  assert.deepEqual(usage.cost.reasons, [
    `the provider reported no input and output token counts for 2 API calls (${id(1)}, ${id(3)})`,
    `no price is declared for model other-model (1 API call) (${id(2)})`,
    `the record of 1 call could not be read (${id(5)})`,
  ]);
  assert.equal(usage.time.activeMs, null);
  const reasons = usage.time.reasons.join(" | ");
  for (const expected of [`was not seen by the engine (it was found after a restart, or recorded before end times were kept) (${id(3)})`, `do not give a duration (the clock went back) (${id(4)})`,
    `the record of 1 call could not be read (${id(5)})`, `the end of 1 tool operation of the model was not seen`, `1 tool operation of the model is running or ended unseen (${id(1)}-op-02)`,
    `the record of 1 tool operation could not be read (${id(2)}-op-01)`])
    assert.ok(reasons.includes(expected), `${expected} in: ${reasons}`);
  assert.equal(usage.time.knownMs, 1_000 + 1_000, "calls 1 and 2 are known");

  // The item set but unknown is not applied, even when its known part is over the limit; requests still apply.
  const status = budgetStatus({ control: { ...NO_BUDGET, requestLimit: 5, costLimit: 1, timeLimitMs: 1, writingReserveCost: 0.5 }, usage, stageId: ES, releaseStages: RELEASE, at: at(0) });
  assert.deepEqual([status.cost.applies, status.cost.reached, status.cost.belowReserve, status.time.applies, status.time.reached], [false, false, false, false, false]);
  assert.match(status.cost.reason!, /^the cost is not known: the provider reported no input and output token counts/);
  assert.deepEqual(reachedItems(status), ["requests"]);
  assert.deepEqual(excludedItems(status).map(item => item.item), ["cost", "time"]);
  assert.match(status.text.remainingBudget, /; cost: 1 USD set but not applied: the cost is not known: /);
  assert.match(status.text.writingReserve, /^requests: not set; cost: 0\.5 USD set but not applied: the cost is not known: .*; time: not set$/);
  const detail = hardBudgetDetail(status, id(9));
  assert.match(detail, /^The hard budget is reached: requests: 5 sent of 5\. The prepared call call-\S+ was not sent\. Usage is never reset; adjust the budget to continue \(exit adjust_budget\)\. Set but not applied because the usage is not known: cost \(the cost is not known: /);
});

test("M12a part B2 (review of part B1, finding 1): a call whose tool-operation records cannot be listed makes the active time not known, named with that call's operations, as an unreadable operation record does; the usage is still read, never a storage error", async t => {
  const received = callMeta(1, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens: 3, outputTokens: 1 }, receivedAt: at(5_000) }, endedAt: at(5_000) },
    [["prepared", 0], ["sent", 1_000], ["received", 5_000]]);
  const second = callMeta(2, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens: 3, outputTokens: 1 }, receivedAt: at(2_000) }, endedAt: at(2_000) },
    [["prepared", 0], ["sent", 1_000], ["received", 2_000]]);
  const store = await storeWith(t, [received, second]);
  // calls/<call>/ops is a file: listing it fails (ENOTDIR), as a listing an I/O failure or an unreadable directory makes fail.
  await store.writeText(`${toolRoundPaths(id(1)).dir}/ops`, "not a directory");
  const usage = await readUsage(store, PRICES);
  assert.deepEqual([usage.calls.sent, usage.tokens.input, usage.cost.amount], [2, 6, 10], "requests, tokens and cost are read as before");
  assert.equal(usage.time.activeMs, null);
  assert.equal(usage.time.knownMs, 4_000 + 1_000);
  assert.deepEqual(usage.time.reasons, [`the tool-operation records of 1 call could not be listed (calls/${id(1)}/ops)`]);
  assert.equal(usage.time.unmeasured, 1);
  // With no time budget set the item is simply not set: nothing is reached, nothing is below a reserve.
  const status = budgetStatus({ control: { ...NO_BUDGET, requestLimit: 5 }, usage, stageId: ES, releaseStages: RELEASE, at: at(0) });
  assert.deepEqual([reachedItems(status), excludedItems(status), status.reserveDetail], [[], [], null]);
  assert.match(status.text.remainingBudget, /; time: not set$/);
});

test("M12a review fix batch 1 (finding 0): a tool-operation record that readToolOp accepts but whose times cannot be read (no history, a history that is not a list, an entry that is not a status with a time, an endedAt that is not text) is counted as a record that cannot be read: the active time is not known and says so, never a TypeError", async t => {
  const received = callMeta(1, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens: 3, outputTokens: 1 }, receivedAt: at(5_000) }, endedAt: at(5_000) },
    [["prepared", 0], ["sent", 1_000], ["received", 5_000]]);
  const malformed = [
    { history: undefined },
    { history: "x" },
    { history: [null] },
    { history: [{ status: "running", at: 6_000 }], endedAt: at(16_000) },
    { history: [{ status: "running", at: at(6_000) }], endedAt: 16_000 },
  ] as unknown as Partial<ToolOpRecord>[];
  const store = await storeWith(t, [received], malformed.map((op, index) => ({ callId: id(1), position: index + 1, op })));
  const usage = await readUsage(store, PRICES);
  assert.deepEqual([usage.calls.sent, usage.tokens.input, usage.cost.amount], [1, 3, 5], "requests, tokens and cost are read as before");
  assert.deepEqual([usage.time.activeMs, usage.time.knownMs, usage.time.unmeasured], [null, 4_000, 5], "the API call's time is the known part");
  assert.deepEqual(usage.time.reasons, [`the record of 5 tool operations could not be read (${id(1)}-op-01, ${id(1)}-op-02, ${id(1)}-op-03, and 2 more)`]);
  // With no time budget set nothing is reached or excluded; with one set it is not applied, and says why (decision D11).
  const off = budgetStatus({ control: NO_BUDGET, usage, stageId: ES, releaseStages: RELEASE, at: at(0) });
  assert.deepEqual([reachedItems(off), excludedItems(off)], [[], []]);
  const timed = budgetStatus({ control: { ...NO_BUDGET, timeLimitMs: 1 }, usage, stageId: ES, releaseStages: RELEASE, at: at(0) });
  assert.equal(timed.time.reason, `the active time is not known: ${usage.time.reasons[0]}`);
  assert.deepEqual(reachedItems(timed), []);
});

test("M12a review fix batch 1 (finding 1): an API call still in flight (status sent, no answer yet) makes the cost not known because it has not been answered yet, never because the provider reported no token counts; its time is not known because it has not ended; once it is answered with usage both apply again", async t => {
  const received = callMeta(1, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens: 3, outputTokens: 1 }, receivedAt: at(5_000) }, endedAt: at(5_000) },
    [["prepared", 0], ["sent", 1_000], ["received", 5_000]]);
  const inFlight = (n: number) => callMeta(n, { status: "sent" }, [["prepared", 0], ["sent", 6_000]]);
  const control = { ...NO_BUDGET, costLimit: 10, timeLimitMs: 3_600_000 };
  const usage = await readUsage(await storeWith(t, [received, inFlight(2)]), PRICES);
  assert.deepEqual([usage.cost.amount, usage.cost.knownAmount, usage.cost.reasons], [null, 5, [`1 API call has not been answered yet (${id(2)})`]]);
  assert.deepEqual(usage.time.reasons, [`1 API call has not ended (${id(2)})`]);
  const status = budgetStatus({ control, usage, stageId: ES, releaseStages: RELEASE, at: at(0) });
  assert.equal(status.cost.reason, `the cost is not known: 1 API call has not been answered yet (${id(2)})`);
  assert.equal(status.time.reason, `the active time is not known: 1 API call has not ended (${id(2)})`);
  assert.ok(!JSON.stringify(status).includes("reported no"), "no reason blames the provider for a call it has not answered yet");
  // Two in flight and one answered without usage: each group is named apart, in the order of the calls.
  const noUsage = callMeta(4, { status: "received", receipt: { finishReason: "stop", receivedAt: at(9_000) }, endedAt: at(9_000) }, [["prepared", 0], ["sent", 8_000], ["received", 9_000]]);
  assert.deepEqual((await readUsage(await storeWith(t, [received, inFlight(2), inFlight(3), noUsage]), PRICES)).cost.reasons,
    [`2 API calls have not been answered yet (${id(2)}, ${id(3)})`, `the provider reported no input and output token counts for 1 API call (${id(4)})`]);
  // Answered with usage: both items apply again.
  const answered = callMeta(2, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 }, receivedAt: at(7_000) }, endedAt: at(7_000) },
    [["prepared", 0], ["sent", 6_000], ["received", 7_000]]);
  const after = budgetStatus({ control, usage: await readUsage(await storeWith(t, [received, answered]), PRICES), stageId: ES, releaseStages: RELEASE, at: at(0) });
  assert.deepEqual([after.cost.applies, after.cost.used, after.cost.reason, after.time.applies, after.time.used], [true, 8, null, true, 5_000]);
});

test("M12a review fix batch 1 (finding 2): a cost is kept to 10 decimals, so a total whose decimal value equals the limit reaches it (0.7 + 0.1 of 0.8; ten calls of 0.1 of 1), a remaining equal to the reserve still kept is not below it, and the request, the pause and the view's remaining state no binary residue", async t => {
  // 0.1 USD per input token: a call of n input tokens costs n/10 USD.
  const tenth: ModelPricesReading = { currency: "USD", prices: new Map([["priced-model", { inputPerMillionTokens: 100_000, outputPerMillionTokens: 0 }]]), problems: [] };
  const priced = (n: number, inputTokens: number) => callMeta(n, { status: "received", receipt: { finishReason: "stop", usage: { inputTokens, outputTokens: 0 }, receivedAt: at(2_000) }, endedAt: at(2_000) },
    [["prepared", 0], ["sent", 1_000], ["received", 2_000]]);
  const judged = async (tokens: number[], control: Partial<typeof NO_BUDGET>) => {
    const usage = await readUsage(await storeWith(t, tokens.map((count, index) => priced(index + 1, count))), tenth);
    return { usage, status: budgetStatus({ control: { ...NO_BUDGET, ...control }, usage, stageId: ES, releaseStages: RELEASE, at: at(0) }) };
  };
  const exact = await judged([7, 1], { costLimit: 0.8 });
  assert.deepEqual([exact.usage.cost.amount, reachedItems(exact.status)], [0.8, ["cost"]], "0.7 + 0.1 is 0.8: reached, the next request is not prepared");
  assert.match(exact.status.text.remainingBudget, /; cost: 0 USD of 0\.8 USD remain \(0\.8 USD used, at the prices declared now\); /);
  assert.equal(hardBudgetDetail(exact.status), "The hard budget is reached: cost: 0.8 USD used of 0.8 USD at the prices declared now. No request was prepared. "
    + "Usage is never reset; adjust the budget to continue (exit adjust_budget).");
  const sum = await judged([1, 2], { costLimit: 0.3 });
  assert.deepEqual([sum.usage.cost.amount, reachedItems(sum.status)], [0.3, ["cost"]]);
  assert.ok(!hardBudgetDetail(sum.status).includes("over it"), `0.1 + 0.2 is 0.3, not over 0.3: ${hardBudgetDetail(sum.status)}`);
  const ten = await judged(Array.from({ length: 10 }, () => 1), { costLimit: 1 });
  assert.deepEqual([ten.usage.cost.amount, reachedItems(ten.status)], [1, ["cost"]], "ten calls of 0.1 USD reach a budget of 1 USD");
  // A limit given with more than 10 decimals is judged at 10, as the cost is: reached, nothing remains, and nothing is over it.
  for (const costLimit of [0.30000000001, 0.29999999999]) {
    const fine = await judged([3], { costLimit });
    assert.deepEqual([reachedItems(fine.status), remainingOf("cost", fine.status.cost)], [["cost"], 0], String(costLimit));
    assert.ok(!hardBudgetDetail(fine.status).includes("over it"), `${costLimit}: ${hardBudgetDetail(fine.status)}`);
  }
  // 0.3 - 0.1 is 0.19999999999999998 in binary: what remains equals the 0.2 kept, so it is not below it (decision D8: equal is not below).
  const reserve = await judged([1], { costLimit: 0.3, writingReserveCost: 0.2 });
  assert.deepEqual([reserve.status.cost.belowReserve, reserve.status.reserveDetail], [false, null]);
  assert.equal(remainingOf("cost", reserve.status.cost), 0.2, "the remaining the view gives (usage.budget.cost.remaining)");
  assert.match(reserve.status.text.remainingBudget, /; cost: 0\.2 USD of 0\.3 USD remain \(0\.1 USD used/);
  assert.equal((await judged([2], { costLimit: 0.3, writingReserveCost: 0.2 })).status.cost.belowReserve, true, "0.1 remains, 0.2 kept: below");
  // Two of the four parts kept (0.075 USD each): 0.15 USD, not 0.15000000000000002.
  assert.equal(reserveAt(0.3, false, RELEASE, MR).held, 0.15);
  // A remaining amount far below a cent is still stated as it is (a limit with more decimals than any price gives).
  const tiny = await judged([3], { costLimit: 0.30001 });
  assert.deepEqual([remainingOf("cost", tiny.status.cost), reachedItems(tiny.status)], [0.00001, []]);
  assert.match(tiny.status.text.remainingBudget, /; cost: 0\.000010 USD of 0\.3 USD remain/);
  assert.equal(callCost(priced(1, 3), { ...tenth, prices: new Map([["priced-model", { inputPerMillionTokens: 0.27, outputPerMillionTokens: 0 }]]) }), 8.1e-7, "a call's cost (the GET calls rows): 3 × 0.27 / 10^6");
});

test("M12a review fix batch 10 (recheck of finding 2): a cost limit typed with more than 10 decimals at a half step is reached exactly when nothing remains; a request that goes out never states that nothing remains, and a pause never states a remainder", () => {
  const judge = (costLimit: number, cost: number, writingReserveCost: number | null = null) =>
    budgetStatus({ control: { ...NO_BUDGET, costLimit, writingReserveCost }, usage: usageOf({ sent: 1, cost }), stageId: ES, releaseStages: RELEASE, at: at(0) });
  // The two cases of the recheck: before, 0.30000000005 of 0.3 used was reached (the pause) while 1e-10 USD remained (the view), and
  // 0.03963469545 of 0.0396346954 used was not reached (the next request went out) while it said "0 USD of 0.0396 USD remain".
  const up = judge(0.30000000005, 0.3);
  assert.deepEqual([reachedItems(up), remainingOf("cost", up.cost)], [["cost"], 0]);
  assert.ok(!hardBudgetDetail(up).includes("over it"), hardBudgetDetail(up));
  const down = judge(0.03963469545, 0.0396346954);
  assert.deepEqual([reachedItems(down), remainingOf("cost", down.cost)], [[], 1e-10]);
  assert.match(down.text.remainingBudget, /; cost: 1\.0e-10 USD of 0\.0396 USD remain \(0\.0396 USD used/);
  // A sweep of usages to 10 decimals against limits within 1.5e-10 of them, half steps among them (a fixed sequence, the same every
  // run): reached exactly when nothing remains; below the reserve exactly when what remains is below what is kept; a request that goes
  // out states a remainder above 0; a pause states no excess of 0 or below the tenth decimal.
  let seed = 20_261_003;
  const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const offsets = [-1e-10, -5e-11, -4.9e-11, 0, 4.9e-11, 5e-11, 5.1e-11, 1e-10, 1.5e-10];
  let checked = 0;
  for (let index = 0; index < 4_000; index += 1) {
    const used = Number((next() * 10).toFixed(10));
    for (const offset of offsets) {
      const status = judge(used + offset, used, 1e-10);
      const remaining = remainingOf("cost", status.cost)!;
      assert.equal(status.cost.reached, remaining === 0, `limit ${used + offset}, used ${used}: reached ${status.cost.reached}, remaining ${remaining}`);
      assert.equal(status.cost.belowReserve, remaining < 1e-10, `limit ${used + offset}, used ${used}: below the reserve`);
      if (status.cost.reached) assert.doesNotMatch(hardBudgetDetail(status), /\(0 USD over it|e-1[1-9] USD over it/, `limit ${used + offset}, used ${used}`);
      else assert.doesNotMatch(status.text.remainingBudget, /cost: 0 USD of/, `limit ${used + offset}, used ${used}`);
      checked += 1;
    }
  }
  assert.equal(checked, 36_000);
});

test("decision D20: the values of the budget block for each item in each state (set and applied, not set, set but not applied), the reserve still kept and released, and the reason detail of a wrap-up; never a figure filled in for want of one", () => {
  const status = (control: Partial<typeof NO_BUDGET>, usage: TaskUsage, stageId: StageId | null = ES) => budgetStatus({ control: { ...NO_BUDGET, ...control }, usage, stageId, releaseStages: RELEASE, at: at(0) });
  const none = status({}, usageOf({ sent: 1 }));
  assert.equal(none.text.remainingBudget, "requests: not set (1 request sent so far in this task, this one not counted); cost: not set; time: not set");
  assert.equal(none.text.writingReserve, "not set");
  assert.equal(none.reserveDetail, null);
  const set = status({ requestLimit: 10, costLimit: 2, timeLimitMs: 3_600_000, writingReserveRequests: 4, writingReserveCost: 1, writingReserveTimeMs: 1_200_000 },
    usageOf({ sent: 3, cost: 0.25, time: 600_000, manual: 2 }), MR);
  assert.equal(set.text.remainingBudget, "requests: 7 of 10 remain (3 requests sent so far in this task, this one not counted); "
    + "cost: 1.75 USD of 2 USD remain (0.25 USD used, at the prices declared now; 2 manual calls with no API charge recorded by this application); "
    + "time: 50 min of 60 min remain (10 min of active time used as of preparing this request: API calls from sending to their end and the model's tool operations, not waits for the user or for a manual answer)");
  const label = (stageId: StageId) => stageLabel(stageId);
  assert.equal(set.text.writingReserve, `requests: 2 kept (${label(JFR)} 1, ${label(FR)} 1), 2 released as their stages began (${label(MD)} 1, ${label(MR)} 1); `
    + `cost: 0.5 USD kept (${label(JFR)} 0.25 USD, ${label(FR)} 0.25 USD), 0.5 USD released as their stages began (${label(MD)} 0.25 USD, ${label(MR)} 0.25 USD); `
    + `time: 10 min kept (${label(JFR)} 5 min, ${label(FR)} 5 min), 10 min released as their stages began (${label(MD)} 5 min, ${label(MR)} 5 min)`);
  const unknown = status({ costLimit: 2, timeLimitMs: 60_000, writingReserveRequests: 4 }, usageOf({ cost: null, costReasons: ["no price is declared for model m (1 API call) (call-x)"], time: null, timeReasons: ["r"] }), null);
  assert.match(unknown.text.remainingBudget, /cost: 2 USD set but not applied: the cost is not known: no price is declared for model m/);
  assert.match(unknown.text.remainingBudget, /time: 1 min set but not applied: the active time is not known: r$/);
  assert.equal(unknown.text.writingReserve, "requests: 4 set but not applied: no hard request budget is set; cost: not set; time: not set");
  const released = status({ requestLimit: 10, writingReserveRequests: 4 }, usageOf({ sent: 3 }), null);
  assert.equal(released.text.writingReserve, `requests: none kept, 4 released as their stages began (${RELEASE.map(stage => `${label(stage)} 1`).join(", ")}); cost: not set; time: not set`);
  // Below the reserve: the detail names each item below it with its figures (the wrap-up's reason sentence, decision D15).
  const below = status({ requestLimit: 10, costLimit: 2, timeLimitMs: 600_000, writingReserveRequests: 8, writingReserveCost: 1.8, writingReserveTimeMs: 60_000 }, usageOf({ sent: 3, cost: 0.4, time: 30_000 }));
  assert.equal(below.reserveDetail, `requests: 7 remain, 8 kept for the later writing stages (${RELEASE.map(stage => `${label(stage)} 2`).join(", ")}); `
    + `cost: 1.6 USD remain, 1.8 USD kept for the later writing stages (${RELEASE.map(stage => `${label(stage)} 0.45 USD`).join(", ")})`, "time: 9.5 min remain, 1 min kept: not below");
  for (const item of [none, set, unknown, released, below]) assert.ok(!/\(0\)/.test(`${item.text.remainingBudget} ${item.text.writingReserve} ${item.reserveDetail}`));
  assert.equal(fillCommon("reason-budget-reserve", { detail: below.reserveDetail! }), `The remaining budget is below the writing reserve still kept for the later writing stages (${below.reserveDetail}).`);
  assert.equal(unrecordedReserveDetail(id(1)), `the figures were not recorded with call ${id(1)}, which began this answer`);
  // Over a budget (the request that reached it, or a budget lowered below the usage): the pause says by how much, and the remaining is 0.
  const over = status({ requestLimit: 2, costLimit: 1, timeLimitMs: 60_000 }, usageOf({ sent: 3, cost: 1.5, time: 90_000 }));
  assert.match(over.text.remainingBudget, /^requests: 0 of 2 remain .*cost: 0 USD of 1 USD remain .*time: 0 s of 1 min remain/);
  assert.equal(hardBudgetDetail(over), "The hard budget is reached: "
    + "requests: 3 sent of 2 (1 over it: a budget is checked before each request, so the request that reached it, or a budget lowered below the usage, leaves the usage above it); "
    + "cost: 1.5 USD used of 1 USD at the prices declared now (0.5 USD over it: a budget is checked before each request, so the request that reached it, or a budget lowered below the usage, leaves the usage above it); "
    + "time: 1.5 min of active time used of 1 min (30 s over it: a budget is checked before each request, so the request that reached it, or a budget lowered below the usage, leaves the usage above it). "
    + "No request was prepared. Usage is never reset; adjust the budget to continue (exit adjust_budget).");
  assert.deepEqual([amountText("requests", 1), amountText("cost", 0.00001234, "USD"), amountText("time", 59_999), amountText("time", 3_600_000)], ["1 request", "0.000012 USD", "60 s", "60 min"]);
});

test("decision D13: model-prices.json is read as far as it can be; a price in another currency, a price that is not a non-negative number, a file without a currency or that is not JSON declares nothing for what it concerns and says so; never a pause", async t => {
  assert.deepEqual(parseModelPrices(""), { currency: null, prices: new Map(), problems: [] });
  const valid = parseModelPrices(JSON.stringify({ schemaVersion: 1, currency: "EUR", models: { a: { inputPerMillionTokens: 0.5, outputPerMillionTokens: 2 }, b: { inputPerMillionTokens: 1, outputPerMillionTokens: 1, currency: "USD" }, c: { inputPerMillionTokens: -1, outputPerMillionTokens: 1 } } }));
  assert.equal(valid.currency, "EUR");
  assert.deepEqual([...valid.prices.keys()], ["a"]);
  assert.match(valid.problems.join(" | "), /models\.b names the currency "USD", not the file's EUR; no price is declared for it\..*models\.c declares no non-negative inputPerMillionTokens/);
  assert.match(parseModelPrices("{ broken").problems[0], /^model-prices\.json is not JSON .*; no price is declared\.$/);
  assert.match(parseModelPrices(JSON.stringify({ models: { a: { inputPerMillionTokens: 1, outputPerMillionTokens: 1 } } })).problems[0], /names no currency/);
  assert.match(parseModelPrices(JSON.stringify({ schemaVersion: 2, currency: "USD", models: {} })).problems[0], /schemaVersion 2 is not 1/);
  const directory = await tempDirectory(t);
  assert.deepEqual(await readModelPrices(path.join(directory, "absent.json")), { currency: null, prices: new Map(), problems: [] });
  await fs.writeFile(path.join(directory, "model-prices.json"), JSON.stringify({ schemaVersion: 1, currency: "USD", models: { m: { inputPerMillionTokens: 3, outputPerMillionTokens: 15 } } }));
  assert.deepEqual((await readModelPrices(path.join(directory, "model-prices.json"))).prices.get("m"), { inputPerMillionTokens: 3, outputPerMillionTokens: 15 });
  // A file that cannot be read is named by its error code, never by the system's message with the file's absolute path (it goes into the notes).
  await fs.mkdir(path.join(directory, "folder.json"));
  const unreadable = await readModelPrices(path.join(directory, "folder.json"));
  assert.equal(unreadable.prices.size, 0);
  assert.match(unreadable.problems[0], /^model-prices\.json could not be read \(E[A-Z]+\); no price is declared\.$/);
  assert.ok(!unreadable.problems[0].includes(path.basename(directory)));
});

// ---------------------------------------------------------------- the engine

/** A clock the provider and the tools advance: a call takes callMs and an operation opMs of active time, nothing else moves it. */
function steppedClock(callMs: number, opMs = 0) {
  let now = T0;
  return { clock: () => new Date(now), call: () => { now += callMs; }, op: () => { now += opMs; } };
}

/** Release stages at the start of the flow for the engine tests (an override of the runtime defaults, as tests override retry delays). */
const EARLY: StageId[] = LIGHTWEIGHT_STAGES.slice(1, 5).map(stage => stage.id);

test("acceptance A2 (decision D8): the writing reserve of each budget item triggers a wrap-up request without tools when the remaining budget falls below the part still kept; once a part is released as its stage begins, the next stage's request offers tools again", async t => {
  // One call uses one unit of the item (a request; 4 USD; 1 min of active time). With a budget of 9 units and a reserve of 8 (2 for each
  // release stage), the first stage's third request has 7 left, below the 8 kept: it is the wrap-up. The second stage begins with 6 left
  // and 6 kept (its part released): not below, so it offers tools again.
  const cases: { item: "requests" | "cost" | "time"; control: Partial<ControlFile>; expected: string }[] = [
    { item: "requests", control: { requestLimit: 9, writingReserveRequests: 8 }, expected: `requests: 7 remain, 8 kept for the later writing stages (${EARLY.map(stage => `${stageLabel(stage)} 2`).join(", ")})` },
    { item: "cost", control: { costLimit: 36, writingReserveCost: 32 }, expected: `cost: 28 USD remain, 32 USD kept for the later writing stages (${EARLY.map(stage => `${stageLabel(stage)} 8 USD`).join(", ")})` },
    { item: "time", control: { timeLimitMs: 540_000, writingReserveTimeMs: 480_000 }, expected: `time: 7 min remain, 8 min kept for the later writing stages (${EARLY.map(stage => `${stageLabel(stage)} 2 min`).join(", ")})` },
  ];
  for (const { item, control, expected } of cases) {
    const { root } = await newTask(t);
    const time = steppedClock(item === "time" ? 60_000 : 1);
    const tools = new ScriptedTools((_operation, number) => { time.op(); return { outcome: "completed", summary: `operation ${number}`, output: "ok" }; });
    // Each call costs 4 USD (1 input and 1 output token at 2 USD each per token); a request that offers tools gets a tool round back.
    const prices: ModelPricesReading = { currency: "USD", prices: new Map([["priced-model", { inputPerMillionTokens: 2_000_000, outputPerMillionTokens: 2_000_000 }]]), problems: [] };
    const provider = new ScriptedProvider(async request => {
      time.call();
      const meta = await readJson<CallMeta>(root, callPaths(request.callId).meta);
      return meta.offeredTools?.length && request.stageId === LIGHTWEIGHT_STAGES[0].id ? { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } } : syntheticAnswer(request);
    });
    const options = { provider, tools, modelId: "priced-model", modelPrices: prices, clock: time.clock, runtime: { budget: { ...RUNTIME_DEFAULTS.budget, reserveReleaseStages: EARLY } } };
    const engine = await LightweightEngine.open(root, options);
    assert.equal((await engine.setRunSettings(control)).rejection, undefined);
    assert.deepEqual((await engine.advance()).view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id], item);
    const first = await Promise.all(provider.callIds.map(callId => readMeta(root, callId)));
    const wrapUps = first.filter(meta => meta.wrapUp === "budget_reserve");
    assert.equal(wrapUps.length, 1, `${item}: one wrap-up request without tools`);
    assert.equal(provider.callIds.indexOf(wrapUps[0].callId), 2, `${item}: the third request of the stage`);
    const wrapUp = wrapUps[0];
    assert.deepEqual([wrapUp.offeredTools, wrapUp.wrapUpDetail], [[], expected], item);
    const request = provider.requests.find(sent => sent.callId === wrapUp.callId)!.requestText;
    assert.ok(request.includes(fillCommon("reason-budget-reserve", { detail: expected })), `${item}: the request says why it offers no tools`);
    const inventory = await readJson<InputInventory>(root, callPaths(wrapUp.callId).inputs);
    assert.equal(inventory.budget?.reserveDetail, expected, `${item}: the inventory records the budget the request states`);
    assert.ok(request.includes(inventory.budget!.text.remainingBudget) && request.includes(inventory.budget!.text.writingReserve));
    // The second stage: its part of the reserve is released as it begins, so what remains is no longer below what is kept.
    assert.deepEqual((await engine.advance()).view.position?.delivered.length, 2);
    const second = await readMeta(root, provider.callIds.at(-1)!);
    assert.equal(second.stageId, LIGHTWEIGHT_STAGES[1].id);
    assert.ok(second.offeredTools?.length, `${item}: the next stage offers tools again once its part is released`);
    assert.ok((await readJson<InputInventory>(root, callPaths(second.callId).inputs)).budget![item].reserve.items[0].released);
    await assertInvariants(root);
    await assertRequestRecords(root, provider.requests);
  }
});

test("M12a part B2 (review of part B1, finding 1): with no budget set, a call whose tool-operation records cannot be listed causes no pause; the next stages are delivered and their requests record the active time as not known", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider();
  const engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
  assert.deepEqual((await engine.advance()).view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id]);
  // The first call's operations directory is a file: listing it fails (before the fix, every later request paused as storage_io).
  await fs.writeFile(path.join(root, toolRoundPaths(provider.callIds[0]).dir, "ops"), "not a directory");
  for (let step = 0; step < 2; step++) {
    const result = await engine.advance();
    assert.ok(!isPause(result.view), `no pause: ${JSON.stringify(result.view.machine)}`);
  }
  assert.deepEqual((await engine.getState()).position?.delivered, LIGHTWEIGHT_STAGES.slice(0, 3).map(stage => stage.id));
  assert.equal(provider.count, 3);
  assert.deepEqual((await readJsonLines<{ kind: string }>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause"), [], "no pause was recorded");
  const budget = (await readJson<InputInventory>(root, callPaths(provider.callIds[2]).inputs)).budget!;
  assert.deepEqual([budget.time.limit, budget.time.used, budget.time.applies, budget.time.reason], [null, null, false, null], "the time is not known and no time budget is set");
  assert.match(budget.text.remainingBudget, /^requests: not set \(2 requests sent so far in this task, this one not counted\); cost: not set; time: not set$/);
});

test("M12a review fix batch 1 (finding 0): with no budget set, an earlier tool-operation record that readToolOp accepts but whose history cannot be read causes no pause (before the fix every later request paused as local_exception and no exit got past it); the next stages are delivered and their requests record the active time as not known", async t => {
  for (const history of [undefined, "x", [null]]) {
    const { root } = await newTask(t);
    const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop" } : syntheticAnswer(request)));
    const engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools() });
    assert.deepEqual((await engine.advance()).view.position?.delivered, [LIGHTWEIGHT_STAGES[0].id]);
    const opFile = path.join(root, toolRoundPaths(provider.callIds[0]).op(1));
    const op = JSON.parse(await fs.readFile(opFile, "utf8")) as Record<string, unknown>;
    if (history === undefined) delete op.history;
    else op.history = history;
    await fs.writeFile(opFile, JSON.stringify(op));
    for (let step = 0; step < 2; step++) {
      const result = await engine.advance();
      assert.ok(!isPause(result.view), `history ${JSON.stringify(history)}: no pause: ${JSON.stringify(result.view.machine)}`);
    }
    assert.deepEqual((await engine.getState()).position?.delivered, LIGHTWEIGHT_STAGES.slice(0, 3).map(stage => stage.id));
    assert.deepEqual((await readJsonLines<{ kind: string }>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause"), [], "no pause was recorded");
    const budget = (await readJson<InputInventory>(root, callPaths(provider.callIds.at(-1)!).inputs)).budget!;
    assert.deepEqual([budget.time.limit, budget.time.used, budget.time.applies, budget.time.reason], [null, null, false, null], "the time is not known and no time budget is set");
  }
});

test("decision D15: a continuation of a budget_reserve wrap-up gives the figures recorded with its first request, even after the budget was raised meanwhile; a first request recorded without them says so (never '(0)')", async t => {
  for (const recorded of [true, false]) {
    const { root } = await newTask(t);
    let engine!: LightweightEngine;
    let firstAnswer: string | null = null;
    const provider = new ScriptedProvider(async (request, number) => {
      if (number > 1) return syntheticAnswer(request);
      // While the wrap-up is in flight the user raises the budget, so nothing is below the reserve any more.
      assert.equal((await engine.setRunSettings({ requestLimit: 1_000 })).rejection, undefined);
      firstAnswer = callPaths(request.callId).answer;
      return { text: "Truncated wrap-up", finishReason: "length" };
    });
    // Without the recorded figures (a wrap-up prepared before M12a part B): the step that opens the continuation fails once, the
    // wrap-up's record is written as such a build wrote it, and the continuation is composed after a restart.
    let armed = !recorded;
    const beforeWrite = async (relative: string) => {
      if (armed && relative === "run/state.json" && firstAnswer && await exists(root, firstAnswer)) { armed = false; throw Object.assign(new Error("injected failure"), { code: "EIO" }); }
    };
    engine = await LightweightEngine.open(root, { provider, tools: new ScriptedTools(), store: { beforeWrite } });
    await engine.setRunSettings({ requestLimit: 5, writingReserveRequests: 6 });
    const first = await engine.advance();
    if (!recorded) {
      assert.ok(isPause(first.view, "storage_io"));
      const callId = provider.callIds[0];
      const meta = await readMeta(root, callId);
      assert.ok(meta.wrapUpDetail);
      delete meta.wrapUpDetail;
      await fs.writeFile(path.join(root, callPaths(callId).meta), JSON.stringify(meta));
      engine = await restart(root, { provider, tools: new ScriptedTools() });
      assert.equal((await engine.executeExit("retry")).rejection, undefined);
    }
    assert.deepEqual((await engine.getState()).position?.delivered, [LIGHTWEIGHT_STAGES[0].id]);
    assert.equal(provider.count, 2, "the wrap-up and one continuation");
    const [root0, continuation] = await Promise.all(provider.callIds.map(callId => readMeta(root, callId)));
    const detail = recorded ? root0.wrapUpDetail! : unrecordedReserveDetail(root0.callId);
    assert.match(detail, recorded ? /^requests: 5 remain, 6 kept/ : /were not recorded/);
    assert.deepEqual([continuation.plan?.purpose, continuation.wrapUp], ["continuation", "budget_reserve"]);
    const text = provider.requests[1].requestText;
    assert.ok(text.includes(fillCommon("reason-budget-reserve", { detail })), `continuation ${recorded ? "with" : "without"} the recorded figures: ${text.slice(text.indexOf("## Tools"), text.indexOf("## Tools") + 400)}`);
    assert.ok(!/\(0\)/.test(text));
    assert.ok(text.includes("requests: 999 of 1000 remain"), "the budget block itself states the budget as it is now");
  }
});

// ---------------------------------------------------------------- M12a review fix batch 2 (findings 9 and 12): the currency of the cost values

test("M12a review fix batch 2 (findings 9 and 12): a cost budget and a writing reserve of cost are applied only in the currency they were given in; read in another one they are set but not applied (never deciding; the texts say why and show them in their own currency); given while no currency was declared they are read in the first currency declared and the texts say so", async t => {
  const usage = (currency: string | null, firstCurrency?: string, cost = 13): TaskUsage => {
    const base = usageOf({ sent: 2, cost });
    return { ...base, cost: { ...base.cost, currency, ...(firstCurrency ? { firstCurrency } : {}) } };
  };
  const judged = (control: Partial<typeof NO_BUDGET>, read: TaskUsage) => budgetStatus({ control: { ...NO_BUDGET, ...control }, usage: read, stageId: ES, releaseStages: RELEASE, at: at(0) });
  // Given in JPY, judged while the prices are declared in USD (13 used would reach 12): nothing is decided in another currency.
  const switched = judged({ requestLimit: 2, costLimit: 12, writingReserveCost: 5, costCurrency: "JPY", writingReserveCostCurrency: "JPY" }, usage("USD", "JPY"));
  const reason = "the cost budget was given in JPY, and the prices are now declared in USD; restate the cost budget";
  assert.deepEqual([switched.cost.applies, switched.cost.reached, switched.cost.belowReserve, switched.cost.reason, reachedItems(switched)], [false, false, false, reason, ["requests"]]);
  assert.deepEqual(excludedItems(switched), [{ item: "cost", reason }]);
  assert.deepEqual(switched.costCurrency, {
    budget: { given: "JPY", readIn: "JPY", notApplied: reason, note: null },
    reserve: { given: "JPY", readIn: "JPY", notApplied: "the writing reserve of cost was given in JPY, and the prices are now declared in USD; restate the writing reserve of cost", note: null },
  });
  assert.match(switched.text.remainingBudget, new RegExp(`; cost: 12 JPY set but not applied: ${reason}; time: not set$`));
  assert.match(switched.text.writingReserve, /; cost: 5 JPY set but not applied: the writing reserve of cost was given in JPY, and the prices are now declared in USD; restate the writing reserve of cost; time: not set$/);
  assert.equal(hardBudgetDetail(switched), "The hard budget is reached: requests: 2 sent of 2. No request was prepared. Usage is never reset; adjust the budget to continue (exit adjust_budget). "
    + `Set but not applied because of its currency: cost (${reason}).`);
  // Restated in USD while the reserve is still in JPY: the budget applies; the reserve is not applied and holds nothing back (7 remain, 19 JPY set).
  const restated = judged({ costLimit: 20, writingReserveCost: 19, costCurrency: "USD", writingReserveCostCurrency: "JPY" }, usage("USD", "JPY"));
  assert.deepEqual([restated.cost.applies, restated.cost.reached, restated.cost.belowReserve, restated.reserveDetail], [true, false, false, null]);
  assert.match(restated.text.remainingBudget, /cost: 7 USD of 20 USD remain \(13 USD used, at the prices declared now\)/);
  assert.match(restated.text.writingReserve, /cost: 19 JPY set but not applied: the writing reserve of cost was given in JPY/);
  // No currency declared now (the price file was removed, or cannot be parsed): a value given in USD is not applied either.
  const noneNow = judged({ costLimit: 0, costCurrency: "USD" }, usage(null, undefined, 0));
  assert.deepEqual([noneNow.cost.applies, noneNow.cost.reached, noneNow.cost.reason], [false, false, "the cost budget was given in USD, and no currency is declared now; restate the cost budget"]);
  // Given while no currency was declared (null; a record written before the currencies were kept reads so too): read in the first currency declared.
  const first = judged({ costLimit: 20, writingReserveCost: 1, costCurrency: null, writingReserveCostCurrency: null }, usage("USD"));
  assert.deepEqual([first.cost.applies, first.cost.used, first.costCurrency.budget.readIn], [true, 13, "USD"]);
  assert.match(first.text.remainingBudget, /cost: 7 USD of 20 USD remain \(13 USD used, at the prices declared now; the cost budget was given before any currency was declared, so read in USD, the first currency declared\)/);
  assert.match(first.text.writingReserve, /cost: 1 USD kept \([^)]*\), the writing reserve of cost was given before any currency was declared, so read in USD, the first currency declared; time/);
  const later = judged({ costLimit: 20, costCurrency: null }, usage("EUR", "USD"));
  assert.deepEqual([later.cost.applies, later.cost.reason],
    [false, "the cost budget was given before any currency was declared, so read in USD, the first currency declared, and the prices are now declared in EUR; restate the cost budget"]);
  assert.match(later.text.remainingBudget, /cost: 20 USD set but not applied: /, "shown in the currency it is read in");
  const never = judged({ costLimit: 20, costCurrency: null }, usage(null, undefined, 0));
  assert.deepEqual([never.cost.applies, never.costCurrency.budget], [true, { given: null, readIn: null, notApplied: null, note: null }], "no currency was ever declared: read as before");
  // The first currency a file declared, written by the service when a change replaces it, is read with the prices and carried by the usage.
  assert.deepEqual([parseModelPrices(JSON.stringify({ currency: "EUR", firstCurrency: "USD", models: {} })).firstCurrency, parseModelPrices(JSON.stringify({ currency: "EUR", models: {} })).firstCurrency,
    parseModelPrices(JSON.stringify({ currency: "EUR", firstCurrency: "USD", models: { m: { inputPerMillionTokens: 1, outputPerMillionTokens: 1 } } })).firstCurrency], ["USD", "EUR", "USD"]);
  const directory = await tempDirectory(t);
  const empty = await storeWith(t, []);
  assert.equal((await readUsage(empty, { currency: "EUR", firstCurrency: "USD", prices: new Map(), problems: [] })).cost.firstCurrency, "USD");
  assert.equal((await readUsage(empty, { currency: "EUR", prices: new Map(), problems: [] })).cost.firstCurrency, "EUR");
  // A price file that exists and cannot be read says so (unreadable), so a cost value is never saved with a currency guessed.
  await fs.mkdir(path.join(directory, "folder.json"));
  assert.match((await readModelPrices(path.join(directory, "folder.json"))).unreadable ?? "", /^E[A-Z]+$/);
  assert.equal((await readModelPrices(path.join(directory, "absent.json"))).unreadable, undefined);
});

test("M12a review fix batch 2 (findings 9 and 12): the engine keeps each cost value with the currency the declared prices name as it is given (run settings, exit adjust_budget); a price file that cannot be read fails such a change as a storage error, never a currency guessed", async t => {
  const { root } = await newTask(t);
  const declared = (currency: string): ModelPricesReading => ({ currency, prices: new Map(), problems: [] });
  const currencies = async () => {
    const control = await readJson<ControlFile>(root, "control.json");
    return [control.costLimit, control.costCurrency, control.writingReserveCost, control.writingReserveCostCurrency];
  };
  let engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(), modelPrices: declared("JPY") });
  assert.equal((await engine.setRunSettings({ costLimit: 12, writingReserveCost: 2 })).rejection, undefined);
  assert.deepEqual(await currencies(), [12, "JPY", 2, "JPY"]);
  assert.equal((await engine.setRunSettings({ costLimit: null, requestLimit: 0 })).rejection, undefined);
  assert.deepEqual(await currencies(), [null, null, 2, "JPY"], "a value removed keeps no currency; the other keeps its own");
  // The prices are now declared in USD: exit adjust_budget keeps the cost budget given with it in USD; the reserve not given keeps JPY.
  engine = await restart(root, { provider: new ScriptedProvider(), modelPrices: declared("USD") });
  assert.ok(isPause((await engine.advance()).view, "hard_budget"));
  assert.equal((await engine.executeExit("adjust_budget", { requestLimit: null, costLimit: 5 })).rejection, undefined);
  assert.deepEqual(await currencies(), [5, "USD", 2, "JPY"]);
  // A price file that exists and cannot be read: a change that gives a cost value fails as storage and changes nothing; one that gives none is saved.
  const directory = await tempDirectory(t);
  await fs.mkdir(path.join(directory, "model-prices.json"));
  engine = await restart(root, { provider: new ScriptedProvider(), modelPrices: path.join(directory, "model-prices.json") });
  await assert.rejects(engine.setRunSettings({ costLimit: 7 }), (error: unknown) => error instanceof StorageIoError && /model-prices\.json/.test(error.message) && !error.message.includes(directory));
  assert.deepEqual(await currencies(), [5, "USD", 2, "JPY"], "nothing was written");
  assert.equal((await engine.setRunSettings({ requestLimit: 9, costLimit: null })).rejection, undefined);
  assert.deepEqual([(await readJson<ControlFile>(root, "control.json")).requestLimit, ...(await currencies())], [9, null, null, 2, "JPY"]);
});
