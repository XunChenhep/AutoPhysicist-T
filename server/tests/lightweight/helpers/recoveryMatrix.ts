// Crash and write-failure injection matrix, part two, shared by injectionMatrixRecovery.test.ts and
// injectionMatrixRecovery2.test.ts, which declare the exit tests with exitMatrix (split in the M5 review so
// the quick layer runs the exit matrices in parallel, as the stage matrices were split in the M4 review;
// M12a part B: the budget scenarios of file 3 are declared in the V2 layer by v2/injectionMatrixBudget2.v2.ts, M12a part B2,
// review of part B1, finding 3: the quick layer keeps two cells per new write point, injectionMatrixBudget.test.ts):
// restart recovery and every exit that writes (standing rule: every new persistent write joins the
// matrix). Each write is injected twice, as a
// failed write and as a crash; the task is then reopened as after a restart and driven to delivery with
// the exits a user would choose. Each cell checks that the injected write is the one its label names.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { TestContext } from "node:test";
import { callPaths } from "../../../src/lightweight/calls.js";
import { LightweightEngine, type ExitInput } from "../../../src/lightweight/engine.js";
import { LIGHTWEIGHT_STAGES, stageDirectory } from "../../../src/lightweight/stages.js";
import type { ControlFile, PauseExitId, TechnicalPauseCause } from "../../../src/lightweight/types.js";
import { preparedAtHardBudget, reachedBeforeFirstRequest } from "./budgetMatrix.js";
import { ScriptedProvider } from "./scriptedProvider.js";
import {
  assertInvariants, assertRequestRecords, callIdsOnDisk, copyTask, CRASHED_PID, crashingStore, exists, injector, isPause, newTask, normalizeWrite, readDelivery, readJson, readJsonLines,
  readMeta, readState, readText, restart, restartedStore,
} from "./taskFixture.js";

export const FIRST = LIGHTWEIGHT_STAGES[0].id;
export const taskAt = copyTask;

/** A task whose first API call was sent (Auto on) and whose process died before the answer was saved. */
export async function crashedAfterSend(t: TestContext): Promise<{ root: string }> {
  const { root } = await newTask(t);
  let dead = false;
  // Opened first (its own restart recovery runs), then Auto is turned on: Auto is on when the process dies.
  const crashing = await LightweightEngine.open(root, { provider: new ScriptedProvider(), store: { lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID,
    beforeWrite: relative => { if (dead) throw new Error("simulated crash: the process is gone"); if (relative.endsWith("answer.txt")) { dead = true; throw new Error("simulated crash"); } } } });
  await crashing.setAuto(true);
  await crashing.advance().catch(() => undefined);
  assert.ok(dead);
  assert.equal((await readJson<{ auto: boolean }>(root, "control.json")).auto, true, "Auto was on when the process died");
  return { root };
}

/** Drives a restarted engine until the first stage is delivered, choosing for each pause the exit a user would. */
export async function driveFirstStage(engine: LightweightEngine, root: string, choose: (cause: TechnicalPauseCause, root: string) => Promise<[PauseExitId, ExitInput]>): Promise<void> {
  for (let step = 0; step < 12; step++) {
    if ((await readState(root).catch(() => null))?.position.delivered.includes(FIRST)) return;
    const view = await engine.getState();
    if (view.machine.kind === "technical_pause") {
      const [exit, input] = await choose(view.machine.cause, root);
      assert.equal((await engine.executeExit(exit, input)).rejection, undefined, `exit ${exit} from ${view.machine.cause}`);
    } else assert.equal((await engine.advance()).rejection, undefined);
  }
  assert.fail(`the first stage was not delivered: ${JSON.stringify((await engine.getState()).machine)}`);
}

export const IMPORTED = "Answer imported after checking the unknown call.\n";

export async function defaultChoice(cause: TechnicalPauseCause, root: string): Promise<[PauseExitId, ExitInput]> {
  if (cause === "call_outcome_unknown") return ["import_manual_answer", { callId: (await readState(root)).openCall!.callId, text: IMPORTED, declaredAuthorKind: "operator" }];
  if (cause === "storage_io") return ["retry", {}];
  if (cause === "incomplete_after_wrapup") return ["register_incomplete_delivery", {}];
  throw new Error(`unexpected pause ${cause}`);
}

/** No call of the first stage is left unknown without a recorded resolution, unless it is the delivered one. */
async function assertNoOrphanUnknownCall(root: string): Promise<void> {
  const delivered = (await readDelivery(root, FIRST)).callIds;
  for (const callId of await callIdsOnDisk(root)) {
    if (!await exists(root, callPaths(callId).meta)) continue;
    const meta = await readMeta(root, callId);
    if (meta.stageId === FIRST && ["unknown", "sent_after_stop", "sent"].includes(meta.status) && !delivered.includes(callId))
      assert.ok(meta.resolution, `call ${callId} (${meta.status}) was left without a resolution`);
  }
}

interface ExitScenario {
  name: string;
  /**
   * The test file that declares it: 1 injectionMatrixRecovery.test.ts, 2 injectionMatrixRecovery2.test.ts, 3 v2/injectionMatrixBudget2.v2.ts
   * (M12a part B; the V2 layer from part B2; every scenario is declared by exactly one).
   */
  file: 1 | 2 | 3;
  /**
   * The exit leaves the run in a pause when nothing fails (M12a part B2: continue_with_limitation over an unreadable control.json is
   * followed by the hard_budget pause of decision D17); by default the exit completes the stage.
   */
  endsInPause?: TechnicalPauseCause;
  exit: PauseExitId;
  produce(t: TestContext): Promise<{ root: string }>;
  input?(root: string): Promise<ExitInput>;
  choose?: (cause: TechnicalPauseCause, root: string) => Promise<[PauseExitId, ExitInput]>;
  /** The template itself is damaged from outside (unreadable state, missing listed file): invariants are checked only after the exits ran. */
  damaged?: boolean;
  /** Checks after the stage was delivered. */
  check(root: string, provider: ScriptedProvider, pausedCall: string | null): Promise<void>;
}

async function unknownCallTemplate(t: TestContext): Promise<{ root: string }> {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(() => { throw new Error("socket hang up after the request was written"); });
  assert.ok(isPause((await (await LightweightEngine.open(root, { provider })).advance()).view, "call_outcome_unknown"));
  return { root };
}

/**
 * M12a part B (decisions D15, D16; design section 4, risk 2): exit adjust_budget from a hard_budget pause of each budget item. Every write
 * of the exit is injected; a pause that is still hard_budget after the restart is left by the same exit again (exits can be repeated).
 * The stage is then delivered by exactly one call: the budget is adjusted once and for all (the control values all new), a call prepared
 * before the budget was lowered is set aside and never sent, and nothing used is reset.
 */
function adjustBudgetScenario(item: "requests" | "cost" | "time", input: ExitInput, produce: (t: TestContext) => Promise<{ root: string }>, check: (root: string) => Promise<void>): ExitScenario {
  return {
    name: `adjust_budget from hard_budget (${item})`, file: 3, exit: "adjust_budget", produce, input: async () => input,
    choose: async (cause, root) => (cause === "hard_budget" ? ["adjust_budget", input] : defaultChoice(cause, root)),
    async check(root, provider) {
      assert.equal(provider.count, 1, "the stage is delivered by one call");
      assert.deepEqual((await readDelivery(root, FIRST)).callIds, provider.callIds);
      const control = await readJson<ControlFile>(root, "control.json");
      for (const [key, value] of Object.entries(input)) assert.equal(control[key as keyof ControlFile], value, `control.json ${key}`);
      await check(root);
    },
  };
}

export const exitScenarios: ExitScenario[] = [
  adjustBudgetScenario("requests", { requestLimit: 5, writingReserveRequests: 1 }, preparedAtHardBudget, async root => {
    // The call prepared before the budget was lowered is set aside, never sent, never counted.
    const setAside = (await Promise.all((await callIdsOnDisk(root)).map(callId => readMeta(root, callId)))).filter(meta => meta.notSent);
    assert.equal(setAside.length, 1);
    assert.deepEqual([setAside[0].status, setAside[0].confirmedFailure?.kind, setAside[0].history.some(entry => entry.status === "sent")], ["no_response_confirmed", "withheld", false]);
  }),
  adjustBudgetScenario("cost", { costLimit: 3 }, t => reachedBeforeFirstRequest(t, { costLimit: 0 }), async () => undefined),
  adjustBudgetScenario("time", { timeLimitMs: 3_600_000, writingReserveTimeMs: 60_000 }, t => reachedBeforeFirstRequest(t, { timeLimitMs: 0 }), async () => undefined),
  {
    // M12a part B2 (decision D17; design section 4, risk 2): the replacement of an unreadable control.json states a hard request budget
    // of the requests sent so far, so the first request of the stage waits as hard_budget until the user states the budget.
    name: "continue_with_limitation with an unreadable control.json (decision D17: a hard request budget of the requests sent so far)", file: 3,
    exit: "continue_with_limitation", damaged: true, endsInPause: "hard_budget",
    async produce(t) {
      const { root } = await newTask(t);
      await fs.writeFile(path.join(root, "control.json"), "{ truncated by an external tool");
      assert.ok(isPause((await (await LightweightEngine.open(root, { provider: new ScriptedProvider() })).advance()).view, "storage_io"));
      return { root };
    },
    choose: async (cause, root) => (cause === "storage_io" ? ["continue_with_limitation", {}] : cause === "hard_budget" ? ["adjust_budget", { requestLimit: null }] : defaultChoice(cause, root)),
    async check(root, provider) {
      assert.equal(provider.count, 1, "the stage is delivered by one call, sent after the budget was stated");
      assert.deepEqual((await readDelivery(root, FIRST)).callIds, provider.callIds);
      assert.equal((await readJson<ControlFile>(root, "control.json")).requestLimit, null, "the budget the user stated");
      assert.ok((await fs.readdir(root)).some(name => name.startsWith("control.unreadable-")), "the unreadable bytes are kept");
      // M12a review fix batch 3 (finding 8): the explanation of the budget the engine set is saved before the replacement, so it
      // survives every injected write: the delivery's notes and the activity record name it.
      const explains = (text: string) => text.includes("control.json could not be read") && text.includes("a hard request budget of 0 (the requests sent so far");
      assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "limitation" && explains(note.text)), "the delivery explains the request budget the engine set");
      assert.ok((await readJsonLines<{ kind: string; detail: string }>(root, "run/activity.jsonl")).some(entry => entry.kind === "limitation" && explains(entry.detail)),
        "the activity explains the request budget the engine set");
    },
  },
  {
    name: "retry_after_check from call_outcome_unknown", file: 1, exit: "retry_after_check", produce: unknownCallTemplate,
    async check(root, provider, pausedCall) {
      assert.ok(provider.count <= 1);
      const delivered = (await readDelivery(root, FIRST)).callIds;
      if (provider.count === 1) assert.deepEqual(delivered, provider.callIds, "the new call is delivered");
      else assert.deepEqual(delivered, [pausedCall]);
      await assertNoOrphanUnknownCall(root);
    },
  },
  {
    name: "continue_with_limitation_new_call from call_outcome_unknown", file: 2, exit: "continue_with_limitation_new_call", produce: unknownCallTemplate,
    async check(root, provider, pausedCall) {
      assert.ok(provider.count <= 1);
      if (provider.count === 1) assert.ok((await readDelivery(root, FIRST)).localNotes.some(note => note.kind === "limitation" && note.text.includes(pausedCall!)));
      await assertNoOrphanUnknownCall(root);
    },
  },
  {
    name: "import_manual_answer from call_outcome_unknown", file: 2, exit: "import_manual_answer", produce: unknownCallTemplate,
    input: async root => ({ callId: (await readState(root)).openCall!.callId, text: IMPORTED, declaredAuthorKind: "operator" }),
    async check(root, provider, pausedCall) {
      assert.equal(provider.count, 0, "the imported answer is delivered; nothing is sent");
      const delivery = await readDelivery(root, FIRST);
      assert.deepEqual(delivery.callIds, [pausedCall]);
      assert.equal(await readText(root, delivery.bodyPath), IMPORTED);
    },
  },
  {
    name: "register_incomplete_delivery from incomplete_after_wrapup", file: 1, exit: "register_incomplete_delivery",
    async produce(t) {
      const { root } = await newTask(t);
      const provider = new ScriptedProvider(() => ({ text: "Truncated partial answer", finishReason: "length" }));
      assert.ok(isPause((await (await LightweightEngine.open(root, { provider })).advance()).view, "incomplete_after_wrapup"));
      return { root };
    },
    async check(root, provider, pausedCall) {
      assert.equal(provider.count, 0);
      const delivery = await readDelivery(root, FIRST);
      assert.equal(delivery.callIds.length, 3, "the wrap-up answer and its two continuations");
      assert.equal(delivery.callIds.at(-1), pausedCall);
      assert.equal(delivery.incomplete, true);
      assert.equal(await readText(root, delivery.bodyPath), "Truncated partial answer".repeat(3));
    },
  },
  {
    name: "continue_with_limitation with an unreadable run/state.json (rebuilt from deliveries)", file: 2, exit: "continue_with_limitation", damaged: true,
    async produce(t) {
      const { root } = await newTask(t);
      await fs.writeFile(path.join(root, "run/state.json"), "{ truncated by an external tool");
      return { root };
    },
    choose: async (cause, root) => (cause === "storage_io" ? ["continue_with_limitation", {}] : defaultChoice(cause, root)),
    async check(root, provider) {
      assert.ok(provider.count <= 1);
      assert.ok((await fs.readdir(path.join(root, "run"))).some(name => name.startsWith("state.unreadable-")), "the unreadable bytes are kept");
    },
  },
  {
    name: "continue_with_limitation when delivery.json lists a missing file (set aside, delivered again from the saved answer)", file: 1, exit: "continue_with_limitation", damaged: true,
    async produce(t) {
      const { root } = await newTask(t);
      const provider = new ScriptedProvider();
      let dead = false;
      const crashing = new LightweightEngine(root, { provider, store: { lockOwnerPid: CRASHED_PID, isProcessAlive: pid => pid !== CRASHED_PID, beforeWrite: relative => {
        if (dead) throw new Error("simulated crash");
        if (relative === "run/current-research.md" && provider.count === 1) { dead = true; throw new Error("simulated crash before the research note"); }
      } } });
      await crashing.advance().catch(() => undefined);
      await fs.rm(path.join(root, `${stageDirectory(FIRST)}/body.md`));
      const engine = await restart(root, { provider: new ScriptedProvider(), store: restartedStore() });
      assert.ok(isPause((await engine.advance()).view, "storage_io"));
      return { root };
    },
    choose: async (cause, root) => (cause === "storage_io" ? ["continue_with_limitation", {}] : defaultChoice(cause, root)),
    async check(root, provider, pausedCall) {
      assert.equal(provider.count, 0, "delivered again from the saved answer");
      const delivery = await readDelivery(root, FIRST);
      assert.deepEqual(delivery.callIds, [pausedCall]);
      assert.equal(await readText(root, delivery.bodyPath), await readText(root, callPaths(pausedCall!).answer));
    },
  },
];

/** The names of the exit scenarios a test file declares (each scenario names its file, so a new one is never left undeclared). */
export function exitScenarioNames(file: 1 | 2 | 3): string[] { return exitScenarios.filter(scenario => scenario.file === file).map(scenario => scenario.name); }

/** The body of the exit matrix test of one scenario (the test files declare the tests, one per scenario). */
export function exitMatrix(name: string): (t: TestContext) => Promise<void> {
  const scenario = exitScenarios.find(item => item.name === name);
  assert.ok(scenario, `unknown exit scenario ${name}`);
  return async t => {
    const template = await scenario.produce(t);
    const probe = await taskAt(t, template);
    const record = injector();
    const recorder = new LightweightEngine(probe, { provider: new ScriptedProvider(), store: { ...restartedStore(), beforeWrite: record.hook } });
    const recorded = await recorder.executeExit(scenario.exit, await scenario.input?.(probe) ?? {});
    assert.equal(recorded.rejection, undefined);
    if (scenario.endsInPause) assert.ok(isPause(recorded.view, scenario.endsInPause), `the exit ends in ${scenario.endsInPause} when nothing fails: ${JSON.stringify(recorded.view.machine)}`);
    else assert.ok(!isPause(recorded.view), `the exit completes the stage when nothing fails: ${JSON.stringify(recorded.view.machine)}`);
    const labels = record.writes.map(normalizeWrite);
    assert.ok(labels.length > 0);
    for (const [index, label] of labels.entries()) for (const mode of ["fail", "crash"] as const) {
      await t.test(`${scenario.exit}: ${mode} before write #${index + 1} (${label})`, async sub => {
        const root = await taskAt(sub, template);
        const pausedCall = (await readJson<{ openCall: { callId: string } | null }>(root, "run/state.json").catch(() => null))?.openCall?.callId ?? null;
        const provider = new ScriptedProvider();
        const inject = injector({ index, mode });
        const crashing = new LightweightEngine(root, { provider, store: crashingStore(inject) });
        await crashing.executeExit(scenario.exit, await scenario.input?.(root) ?? {}).catch(() => undefined);
        assert.equal(normalizeWrite(inject.writes[index] ?? "(no such write)"), label, "the injected write is the one the cell names");
        const engine = await restart(root, { provider, store: restartedStore() });
        if (!scenario.damaged) await assertInvariants(root);
        await driveFirstStage(engine, root, scenario.choose ?? defaultChoice);
        await assertInvariants(root);
        const state = await readState(root);
        assert.deepEqual(state.position.delivered, [FIRST], "delivered exactly once");
        await scenario.check(root, provider, pausedCall);
        if (provider.count) await assertRequestRecords(root, provider.requests);
      });
    }
  };
}
