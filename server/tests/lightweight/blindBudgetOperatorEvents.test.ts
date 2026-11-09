// M12a part B guard of the blind layer (design section 4, risk 9: "不新增 class=user_action 的引擎事件"): the blind audit
// (tools/lightweight/blind/operatorEvents.mjs isOperatorEvent) counts every engine event of class user_action without an origin, or with
// origin user, as an operator input that a chain record must account for. The budget's own writes (the budget values of the run
// settings, the budget snapshot of a request, a budget_reserve wrap-up, a hard_budget pause before a request or before a prepared call
// is sent, a prepared call set aside by exit adjust_budget, the end of a call or operation) add no such event: the only operator events
// of a budget-driven run are the inputs the operator made (here the exits adjust_budget).
import assert from "node:assert/strict";
import test from "node:test";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { blindUrl } from "./helpers/blindHarness.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { isPause, newTask, readJsonLines, readState } from "./helpers/taskFixture.js";

const { isOperatorEvent } = await import(blindUrl("operatorEvents.mjs")) as { isOperatorEvent: (value: unknown) => boolean };

test("M12a part B: the budget's writes add no event the blind audit counts as an operator input; the exits adjust_budget are the only ones", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider((request, number) => (number === 1 ? { text: toolBlock([{ tool: "list_files" }]), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } }
    : { text: `# ${request.stageId}\n\nOffline engine fixture for call ${request.callId}.\n`, finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } }));
  const prices = { currency: "USD", prices: new Map([["priced-model", { inputPerMillionTokens: 1, outputPerMillionTokens: 1 }]]), problems: [] };
  const options = { provider, tools: new ScriptedTools(), modelId: "priced-model", modelPrices: prices };
  let engine = await LightweightEngine.open(root, options);
  const events = () => readJsonLines<RunEvent>(root, "run/events.jsonl");
  // The run settings of every budget item: no event at all.
  assert.equal((await engine.setRunSettings({ requestLimit: 3, costLimit: 10, timeLimitMs: 3_600_000, writingReserveRequests: 3, writingReserveCost: 1, writingReserveTimeMs: 60_000 })).rejection, undefined);
  assert.equal((await engine.setRequestLimit(3)).rejection, undefined);
  assert.deepEqual(await events(), [], "budget settings write control.json only");
  // 3 requests and a reserve of 3 (0, 1, 1, 1): a request with tools and its operation, then a budget_reserve wrap-up deliver the
  // first stage; the second is delivered by a wrap-up; the third pauses at the hard budget before anything is prepared.
  assert.equal((await engine.advance()).rejection, undefined);
  assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await readState(root)).position.delivered.length, 2);
  assert.equal(provider.count, 3);
  assert.ok(isPause((await engine.advance()).view, "hard_budget"));
  // The exits are the operator's inputs: one that leaves the budget reached, then, after a restart, one that lets the stage go on.
  assert.equal((await engine.executeExit("adjust_budget", { requestLimit: 3 })).rejection, undefined);
  engine = await LightweightEngine.open(root, options);
  assert.equal((await engine.executeExit("adjust_budget", { requestLimit: 10, writingReserveRequests: null })).rejection, undefined);
  assert.deepEqual((await readState(root)).position.delivered.length, 3);
  const all = await events();
  const operator = all.filter(event => isOperatorEvent(event));
  assert.deepEqual(operator.map(event => [event.kind, event.kind === "exit" ? event.exitId : null]), [["exit", "adjust_budget"], ["exit", "adjust_budget"]],
    `only the operator's exits: ${JSON.stringify(all.map(event => [event.kind, event.class]))}`);
  assert.ok(all.filter(event => !isOperatorEvent(event)).every(event => event.kind === "technical_pause" && event.cause === "hard_budget" && event.class === "technical_condition"),
    "the engine's own budget events are its technical pauses");
});
