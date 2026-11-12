// SYNTHETIC / NOT RESEARCH. Guidance and unchanged forward transport only.
// This post-patch regression must not pass on the characterized pre-patch guidance.
// Scripted facts test guidance/transport only, never a model's numerical judgement.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex } from "../../src/lightweight/stages.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, exists, newTask, readDelivery, readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const LABEL = "SYNTHETIC M129 ACCURACY WORK FEASIBILITY - NOT RESEARCH";
const PLANNING_ADDITION = "Before expensive refinement, compare the method's forecast total error at the declared work ceiling with each original accuracy target, using available analysis or justified convergence observations; distinguish forecast, measurement and unknowns.";
const PREPARATION_ADDITION = "Before expensive refinement, revisit the forecast error at the work ceiling; when it does not support the original criterion, revise the route or retain an unresolved assessment. A loose bound or unknown convergence rate alone does not establish actual accuracy failure or that all methods are infeasible.";
const segment = LIGHTWEIGHT_STAGES.slice(stageIndex("programming_plan"), stageIndex("evidence_synthesis"));
const contractPath = stageDirectory("data_contract") + "/body.md";
const decisionPath = stageDirectory("calculation_need_check") + "/body.md";
const noSciencePass = /"(?:scientific|certification|feasibility)[^"]*(?:pass|accept)[^"]*"\s*:/i;
const scenarios = [
  {
    name: "ordinary quadrature accuracy has a finite-work forecast shortfall",
    contract: "Original toy quadrature target: total absolute error <= 1/20000 on the declared interval, with a work ceiling of 80 panels. This is ordinary accuracy validation, not a required formal certificate or statistical experiment.",
    facts: "Scripted forecast only: the declared error model is 4/N^2, so the 80-panel ceiling forecasts 1/1600, above the unchanged original target. No actual integral or run exists. The route needs reconsideration and the claim remains unresolved; a forecast is not an observed failure or proof that all methods fail.",
  },
  {
    name: "a loose upper bound and unknown order do not establish failure",
    contract: "Original toy interpolation target: total error <= 1/5000 under the original domain and work ceiling. No numerical value may be weakened after inspecting an outcome.",
    facts: "Only a loose upper bound of 1/1000 is available; the convergence order and cost are unmeasured. There is no error lower bound or executed test. Accuracy remains unresolved, not failed, and no all-method infeasibility conclusion follows. No additional prototype is compulsory.",
  },
  {
    name: "an affordable alternative forecast is not an executed replacement",
    contract: "Original toy linear-system target: combined solution error <= 1/5000 under the declared norm, with the original work ceiling retained.",
    facts: "An alternative method is forecast to fit the work ceiling under untested assumptions. It is unimplemented and unexecuted; no downstream scientific operation has consumed its outputs. Forecast affordability is neither measured cost nor accuracy validation. The original target and unresolved claim remain in force.",
  },
  {
    name: "analytical-only work requires no compulsory numerical preflight",
    contract: "This toy analytical-only question has no numerical acceptance target, computation requirement, certificate or statistical experiment.",
    facts: "No numerical method, work ceiling, pilot, program or measurement is applicable. This ordinary analytical-only delivery requests no tools and claims no numerical or journal result.",
  },
];

test("M129 ordinary accuracy and work-ceiling guidance reaches actual requests without changing partial forward delivery (SYNTHETIC / NOT RESEARCH)", async t => {
  for (const scenario of scenarios) await t.test(scenario.name, async subtest => {
    const { root } = await newTask(subtest, { researchNote: LABEL + "\nNo research result exists.\n" });
    const original = LABEL + "\n" + scenario.contract + "\n";
    const decision = LABEL + "\nOriginal Calculation-Need Check for " + scenario.name + ":\n" + scenario.contract + "\n";
    const setupProvider = new ScriptedProvider(request => ({
      text: request.stageId === "data_contract" ? original
        : request.stageId === "calculation_need_check" ? decision
        : LABEL + "\nSynthetic upstream delivery; no science performed.\n",
      finishReason: "stop",
    }));
    const setupTools = new ScriptedTools();
    const setup = await restart(root, { provider: setupProvider, tools: setupTools, offeredTools: ["read_file", "python"] });
    assert.equal((await setup.setStopBoundary("calculation_need_check")).rejection, undefined);
    for (const stage of LIGHTWEIGHT_STAGES.slice(0, stageIndex("programming_plan")))
      assert.equal((await setup.advance()).rejection, undefined, stage.id);
    assert.equal(setupTools.count, 0);

    const body = LABEL + "\n" + original + scenario.facts + "\nNo tools or scientific validation are claimed.\n";
    const provider = new ScriptedProvider(() => ({ text: body, finishReason: "stop" }));
    const tools = new ScriptedTools();
    const engine = await restart(root, { provider, tools, offeredTools: ["read_file", "python"] });
    assert.equal((await engine.setStopBoundary("computation_review")).rejection, undefined);
    for (const stage of segment) {
      assert.equal((await engine.advance()).rejection, undefined, stage.id);
      const request = provider.requests.at(-1)!;
      const task = LIGHTWEIGHT_FLOW.stageTexts[stage.id].trimEnd();
      assert.ok(request.requestText.includes(task), "whole production stage task reaches the actual scripted request");
      if (stage.id === "programming_plan") assert.ok(task.includes(PLANNING_ADDITION), "ordinary accuracy comparison is not restricted to formal certification");
      if (stage.id === "program_data_preparation") {
        assert.ok(task.includes(PREPARATION_ADDITION));
        assert.match(task, /without silently relaxing it or demanding a universal rigorous bound/i);
      }
      assert.ok(request.requestText.includes(original), "the original criterion is provided unchanged, not reconstructed");
      const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
      const entries = inventory.entries.filter(entry => entry.path === contractPath);
      assert.equal(entries.length, 1);
      assert.deepEqual([entries[0].delivery, entries[0].bytes, entries[0].sha256],
        ["provided", Buffer.byteLength(original), sha256(original)]);
      if (stage.id === "computation_review") {
        assert.ok(request.requestText.includes(decisionPath), "the unchanged original decision remains available by path");
        assert.ok(!request.requestText.includes(decision), "a path-only decision is not represented as fully read");
        const decisions = inventory.entries.filter(entry => entry.path === decisionPath);
        assert.equal(decisions.length, 1);
        assert.deepEqual([decisions[0].level, decisions[0].delivery, decisions[0].bytes, decisions[0].sha256],
          [3, "path_only", Buffer.byteLength(decision), null]);
        assert.ok(request.requestText.includes(scenario.facts), "forecast, unknown or unrun account remains visible to review");
      }
      const delivery = await readDelivery(root, stage.id);
      assert.equal(delivery.incomplete, false, "scientific incompleteness is an ordinary forward delivery");
      assert.equal(delivery.callIds.length, 1, "no mandatory prototype, repair, tool follow-up or extra call");
      assert.deepEqual(delivery.toolRoundCallIds, []);
      assert.deepEqual(delivery.files, []);
      assert.equal(delivery.researchNote.givenSeparately, false);
      assert.equal(delivery.issuesAndRevisions.givenSeparately, false);
      assert.equal(await readText(root, stageDirectory(stage.id) + "/body.md"), body);
      assert.equal(await readText(root, callPaths(delivery.callIds[0]).answer), body, "author bytes are not rewritten");
      assert.doesNotMatch(JSON.stringify(delivery), noSciencePass);
    }
    assert.equal(provider.count, segment.length);
    assert.deepEqual(provider.requests.map(request => request.stageId), segment.map(stage => stage.id));
    assert.equal(tools.count, 0, "the controller performs no implicit science or mathematical pilot");
    assert.equal(await exists(root, "run/executions"), false, "scripted forecasts do not manufacture receipts");
    assert.equal(await readText(root, contractPath), original);
    assert.equal(await readText(root, decisionPath), decision);
    assert.equal(sha256(await readText(root, decisionPath)), sha256(decision), "original decision SHA is verified on saved bytes, not claimed for an unread path-only request");
    const state = await readState(root);
    assert.deepEqual(state.position.delivered.slice(stageIndex("programming_plan")), segment.map(stage => stage.id));
    assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(state.position.stageId, "evidence_synthesis");
    assert.doesNotMatch(JSON.stringify(state), noSciencePass);
    assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl"))
      .filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
    await assertInvariants(root);
    await assertRequestRecords(root, [...setupProvider.requests, ...provider.requests]);
  });
});
