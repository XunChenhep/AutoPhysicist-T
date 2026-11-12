// Crash and write-failure injection of the budget's write points in the engine (M12a part B; implementation plan M12a acceptance
// "注入矩阵扩展到预算与用量记录"; design section 4, risk 2): the quick layer injects each new write point, or each existing write that
// now carries a budget record, twice, as a failed write and as a crash (that write and every later one fail, as if the process had
// died), as the G5 precedent does; every write of the adjust_budget exit is injected by the exit matrix (recoveryMatrix.ts, the
// scenarios of file 3). The write points:
//   control.json    the budget values of exit adjust_budget, written together (after a restart all old or all new), with the currency
//                   of the cost value (M12a review fix batch 2);
//   set aside       the meta.json write of exit adjust_budget that sets aside a call prepared and never sent;
//   inputs.json     the budget snapshot a request states (calls.ts prepare);
//   wrapUpDetail    the meta.json of a budget_reserve wrap-up, with the figures of its reason (calls.ts prepare);
//   endedAt         the meta.json receipt write, with the end of the call the engine saw (calls.ts saveAnswer);
//   op endedAt      the ops/NN.json result write, with the end of the operation the engine saw (engine.ts saveToolResult).
// After each cell the task is reopened as after a restart (crash) or continued (failure) and driven until the first stage is
// delivered; the cell checks the record it names and assertInvariants (with the usage invariants of taskFixture.ts).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import type { ModelPricesReading } from "../../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions, type ExitInput } from "../../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES } from "../../../src/lightweight/stages.js";
import { toolRoundPaths, type ToolOpRecord } from "../../../src/lightweight/toolRounds.js";
import type { ControlFile } from "../../../src/lightweight/types.js";
import { ScriptedProvider } from "./scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./scriptedTools.js";
import {
  assertInvariants, assertRequestRecords, callIdsOnDisk, copyTask, crashingStore, exists, injector, isPause, newTask, normalizeWrite, readDelivery, readJson, readMeta, readState, readText,
  restart, restartedStore,
} from "./taskFixture.js";

const FIRST = LIGHTWEIGHT_STAGES[0].id;

/**
 * A task at its first stage whose first call was prepared (the user paused just as its meta was written) and whose request budget was
 * then set to 0: the resumed run holds the prepared call at the hard budget (engine.ts send). Its request states no budget.
 */
export async function preparedAtHardBudget(t: TestContext): Promise<{ root: string; prepared: string }> {
  const { root } = await newTask(t);
  let engine!: LightweightEngine;
  engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(), store: { beforeWrite: async relative => {
    if (relative.endsWith("meta.json") && !(await fs.readFile(path.join(root, relative), "utf8").catch(() => ""))) await engine.pause();
  } } });
  const paused = await engine.advance();
  const prepared = paused.view.openCall!.callId;
  assert.equal((await readMeta(root, prepared)).status, "prepared");
  engine = await restart(root, { provider: new ScriptedProvider() });
  assert.equal((await engine.setRunSettings({ requestLimit: 0 })).rejection, undefined);
  assert.ok(isPause((await engine.resume()).view, "hard_budget"));
  assert.equal((await readMeta(root, prepared)).status, "prepared");
  return { root, prepared };
}

/** A new task whose first stage pauses at the hard budget of one item before anything is prepared (a budget of 0, nothing used). */
export async function reachedBeforeFirstRequest(t: TestContext, budget: Partial<ControlFile>): Promise<{ root: string }> {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider() });
  assert.equal((await engine.setRunSettings(budget)).rejection, undefined);
  assert.ok(isPause((await engine.advance()).view, "hard_budget"));
  return { root };
}

/** Drives a task until the first stage is delivered, with the exit a user would choose for each pause (adjust: the budget of a hard_budget pause). */
async function deliverFirstStage(engine: LightweightEngine, root: string, adjust: ExitInput): Promise<void> {
  for (let step = 0; step < 12; step++) {
    if ((await readState(root)).position.delivered.includes(FIRST)) return;
    const view = await engine.getState();
    if (view.machine.kind !== "technical_pause") { assert.equal((await engine.advance()).rejection, undefined); continue; }
    const cause = view.machine.cause;
    const [exit, input]: [Parameters<LightweightEngine["executeExit"]>[0], ExitInput] = cause === "storage_io" ? ["retry", {}] : cause === "call_outcome_unknown" ? ["retry_after_check", {}]
      : cause === "hard_budget" ? ["adjust_budget", adjust] : assert.fail(`unexpected pause ${cause}: ${view.machine.detail}`);
    assert.equal((await engine.executeExit(exit, input)).rejection, undefined, `exit ${exit} from ${cause}`);
  }
  assert.fail(`the first stage was not delivered: ${JSON.stringify((await engine.getState()).machine)}`);
}

interface WritePoint {
  name: string;
  /** The task the cell copies, and what runs on it (the writes recorded and injected are those of this operation). */
  template(t: TestContext): Promise<{ root: string; prepared?: string }>;
  operation(engine: LightweightEngine): Promise<unknown>;
  options?: () => EngineOptions;
  /** The injected write: the occurrence (from 1) of this label among the operation's writes. */
  label: string;
  occurrence: number;
  /** The budget a hard_budget pause is adjusted to while the stage is driven. */
  adjust: ExitInput;
  /** Checks after the injected operation (before the stage is driven), then after the stage is delivered. */
  afterInjection?(root: string, mode: "fail" | "crash"): Promise<void>;
  check(root: string, provider: ScriptedProvider, mode: "fail" | "crash", template: { prepared?: string }): Promise<void>;
}

const ADJUSTED: ExitInput = { requestLimit: 4, costLimit: 9 };

/** One tool round (one operation) as the answer to the first request, the scripted delivery to every other one. */
function toolRoundProvider(): ScriptedProvider {
  return new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } }
    : { text: `# ${request.stageId}\n\nOffline engine fixture for call ${request.callId}.\n`, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } }));
}

/** A task whose first request is a budget_reserve wrap-up: 5 requests, a reserve of 6, tools configured. */
async function reserveTemplate(t: TestContext): Promise<{ root: string }> {
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(), tools: new ScriptedTools() });
  assert.equal((await engine.setRunSettings({ requestLimit: 5, writingReserveRequests: 6 })).rejection, undefined);
  return { root };
}

/** The budget the delivered request of the first stage stated is the one its inventory records. */
async function deliveredBudget(root: string, provider: ScriptedProvider): Promise<{ callId: string; inventory: InputInventory }> {
  const callId = (await readDelivery(root, FIRST)).callIds.at(-1)!;
  const inventory = await readJson<InputInventory>(root, callPaths(callId).inputs);
  assert.ok(inventory.budget, `${callId}: the inventory records the budget`);
  const request = provider.requests.find(item => item.callId === callId)?.requestText ?? await readText(root, callPaths(callId).request);
  assert.ok(request.includes(inventory.budget.text.remainingBudget) && request.includes(inventory.budget.text.writingReserve), `${callId}: the request states the budget its inventory records`);
  return { callId, inventory };
}

async function controlBudget(root: string): Promise<[number | null, number | null]> {
  const control = await readJson<ControlFile>(root, "control.json");
  return [control.requestLimit, control.costLimit ?? null];
}

/** M12a review fix batch 2 (findings 9 and 12): prices declared in USD, so a cost value given is kept with "USD" in the same change. */
const USD_DECLARED: ModelPricesReading = { currency: "USD", prices: new Map(), problems: [] };
async function controlCostCurrency(root: string): Promise<[number | null, number | null, string | null]> {
  const control = await readJson<ControlFile>(root, "control.json");
  return [control.requestLimit, control.costLimit ?? null, control.costCurrency ?? null];
}

export const BUDGET_WRITE_POINTS: WritePoint[] = [
  {
    name: "control.json of exit adjust_budget (requestLimit, costLimit and its currency written together)", template: preparedAtHardBudget,
    options: () => ({ modelPrices: USD_DECLARED }),
    operation: engine => engine.executeExit("adjust_budget", ADJUSTED), label: "write:control.json", occurrence: 1, adjust: ADJUSTED,
    async afterInjection(root) {
      assert.ok([JSON.stringify([0, null, null]), JSON.stringify([4, 9, "USD"])].includes(JSON.stringify(await controlCostCurrency(root))), "the budget values are all old or all new");
    },
    async check(root, provider, _mode, template) {
      assert.deepEqual(await controlCostCurrency(root), [4, 9, "USD"]);
      assert.equal(provider.count, 1);
      assert.ok(!provider.callIds.includes(template.prepared!), "the prepared call is never sent");
      assert.equal((await readMeta(root, template.prepared!)).notSent, true);
    },
  },
  {
    name: "meta.json of exit adjust_budget setting aside the prepared call", template: preparedAtHardBudget,
    operation: engine => engine.executeExit("adjust_budget", ADJUSTED), label: "write:calls/<call>/meta.json", occurrence: 1, adjust: ADJUSTED,
    async afterInjection(root, mode) {
      // The call is set aside before the budget is written, so a failure here leaves both as they were; never a prepared call sent under a new budget.
      assert.deepEqual(await controlBudget(root), [0, null], `${mode}: the budget is not written when setting the call aside failed`);
    },
    async check(root, provider, _mode, template) {
      const setAside = await readMeta(root, template.prepared!);
      assert.deepEqual([setAside.status, setAside.notSent, setAside.confirmedFailure?.kind], ["no_response_confirmed", true, "withheld"]);
      assert.equal(provider.count, 1);
      assert.ok(!provider.callIds.includes(template.prepared!), "the prepared call is never sent");
      assert.match(provider.requests[0].requestText, /requests: 4 of 4 remain \(0 requests sent so far/, "the new call states the adjusted budget");
    },
  },
  {
    name: "inputs.json with the budget snapshot of a request", template: reserveTemplate, options: () => ({ tools: new ScriptedTools() }),
    operation: engine => engine.advance(), label: "write:calls/<call>/inputs.json", occurrence: 1, adjust: { requestLimit: null },
    async check(root, provider) { await deliveredBudget(root, provider); },
  },
  {
    name: "meta.json of a budget_reserve wrap-up with wrapUpDetail", template: reserveTemplate, options: () => ({ tools: new ScriptedTools() }),
    operation: engine => engine.advance(), label: "write:calls/<call>/meta.json", occurrence: 1, adjust: { requestLimit: null },
    async check(root, provider) {
      const { callId, inventory } = await deliveredBudget(root, provider);
      const meta = await readMeta(root, callId);
      assert.equal(meta.wrapUp, "budget_reserve");
      assert.equal(meta.wrapUpDetail, inventory.budget!.reserveDetail, "the wrap-up records the figures its request states");
    },
  },
  {
    name: "meta.json receipt with the end of the call (endedAt)", template: reserveTemplate, options: () => ({ tools: new ScriptedTools() }),
    operation: engine => engine.advance(), label: "write:calls/<call>/meta.json", occurrence: 3, adjust: { requestLimit: null },
    async check(root, provider, mode) {
      const { callId } = await deliveredBudget(root, provider);
      assert.equal(typeof (await readMeta(root, callId)).endedAt, "string", "the delivered call records its end");
      if (mode === "crash") {
        // The process died before the receipt: the restart finds the call sent without an answer; its end is not known.
        const metas = await Promise.all((await callIdsOnDisk(root)).map(id => readMeta(root, id)));
        assert.ok(metas.some(meta => meta.status === "unknown" && meta.endedAt === undefined), "the call found after the restart records no end");
      }
    },
  },
  {
    name: "ops/NN.json result with the end of the operation (endedAt)", template: async t => ({ root: (await newTask(t)).root }), options: () => ({ tools: new ScriptedTools() }),
    operation: engine => engine.advance(), label: "write:calls/<call>/ops/01.json", occurrence: 3, adjust: { requestLimit: null },
    async check(root, _provider, mode) {
      const rounds = (await Promise.all((await callIdsOnDisk(root)).map(async id => (await exists(root, toolRoundPaths(id).op(1)) ? id : null)))).filter(Boolean);
      assert.equal(rounds.length, 1, "one tool round");
      const op = await readJson<ToolOpRecord>(root, toolRoundPaths(rounds[0]!).op(1));
      assert.equal(op.status, "result_saved");
      if (mode === "fail") assert.deepEqual([op.result?.outcome, typeof op.endedAt], ["completed", "string"], "the result held in memory is saved with its end");
      else assert.deepEqual([op.result?.outcome, op.endedAt], ["interrupted", undefined], "an operation found running after a restart records no end");
    },
  },
];

/** The writes the operation of a write point makes on a copy of its template, normalized. */
async function recordedWrites(t: TestContext, point: WritePoint, template: { root: string }): Promise<string[]> {
  const root = await copyTask(t, template);
  const record = injector();
  const provider = point.name.startsWith("ops/") ? toolRoundProvider() : new ScriptedProvider();
  const engine = new LightweightEngine(root, { provider, ...point.options?.(), store: { ...restartedStore(), beforeWrite: record.hook } });
  await point.operation(engine);
  return record.writes.map(normalizeWrite);
}

/** The two cells (failed write, crash) of one write point. */
export async function budgetWritePoint(t: TestContext, point: WritePoint): Promise<void> {
  const template = await point.template(t);
  const labels = await recordedWrites(t, point, template);
  const positions = labels.flatMap((label, index) => (label === point.label ? [index] : []));
  const index = positions[point.occurrence - 1];
  assert.ok(index !== undefined, `${point.name}: ${point.label} is written ${point.occurrence} time(s): ${labels.join(", ")}`);
  for (const mode of ["fail", "crash"] as const) {
    await t.test(`${point.name}: ${mode} before write #${index + 1} (${point.label})`, async sub => {
      const root = await copyTask(sub, template);
      const provider = point.name.startsWith("ops/") ? toolRoundProvider() : new ScriptedProvider();
      const inject = injector({ index, mode });
      const crashing = new LightweightEngine(root, { provider, ...point.options?.(), store: crashingStore(inject) });
      await Promise.resolve(point.operation(crashing)).catch(() => undefined);
      assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), point.label, "the injected write is the one the cell names");
      const engine = mode === "fail" ? crashing : await restart(root, { provider, ...point.options?.(), store: restartedStore() });
      await point.afterInjection?.(root, mode);
      await assertInvariants(root);
      await deliverFirstStage(engine, root, point.adjust);
      await assertInvariants(root);
      assert.deepEqual((await readState(root)).position.delivered, [FIRST], "delivered exactly once");
      await point.check(root, provider, mode, template);
      if (provider.count) await assertRequestRecords(root, provider.requests);
    });
  }
}
