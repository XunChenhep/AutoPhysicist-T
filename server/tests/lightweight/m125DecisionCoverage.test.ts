// SYNTHETIC / NOT RESEARCH. Guidance and unchanged transport only. The controller
// neither certifies these scripted facts nor substitutes a calculation for the model.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import type { InputInventory } from "../../src/lightweight/calls.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex } from "../../src/lightweight/stages.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, exists, newTask, readDelivery, readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const LABEL = "SYNTHETIC M125 INDEPENDENT CONDITIONS - NOT RESEARCH";
const segment = LIGHTWEIGHT_STAGES.slice(stageIndex("programming_plan"), stageIndex("evidence_synthesis"));
const segmentIds = segment.map(stage => stage.id);
const contractPath = `${stageDirectory("data_contract")}/body.md`;
const decisionPath = `${stageDirectory("calculation_need_check")}/body.md`;
const cases = [
  {
    name: "a coarse decision leaves another original accuracy obligation unresolved",
    contract: "Original toy condition A: decide the declared predicate. Original toy condition B: the uncertainty output must have error <= 1/100. Both are independent original obligations.",
    facts: "Scripted partial fact: the coarse enclosure settles A only. B has a bound of 1/20, not 1/100. Full certification and its dependent claim remain unresolved; no threshold is revised.",
  },
  {
    name: "a fixed floor blocks this route, not all methods or the scientific proposition",
    contract: "Original toy condition: combined error <= 1/10 on the declared domain. It covers every component and is not weakened if this route is unworkable.",
    facts: "Scripted route limitation: the bound is at least a fixed 3/10 for all permitted precision and step controls. An alternative is proposed but unimplemented and unexecuted. This is not scientific exclusion or a proof that all alternatives fail. Certification remains unresolved.",
  },
];

test("M125 separate original conditions and Calculation-Need Check reach actual review without an added gate (SYNTHETIC)", async t => {
  for (const scenario of cases) await t.test(scenario.name, async subtest => {
    const { root } = await newTask(subtest, { researchNote: `${LABEL}\nNo research result exists.\n` });
    const original = `${LABEL}\n${scenario.contract}\n`;
    const decision = `${LABEL}\nSTAGE16_ONLY_OBLIGATION: required domain and coverage stay as declared; optional breadth cannot replace them.\n`;
    const upstream = new ScriptedProvider(request => ({ text: request.stageId === "data_contract" ? original
      : request.stageId === "calculation_need_check" ? decision : `${LABEL}\nNo scientific work was performed.\n`, finishReason: "stop" }));
    const upstreamTools = new ScriptedTools();
    const setup = await restart(root, { provider: upstream, tools: upstreamTools, offeredTools: ["read_file", "python"] });
    assert.equal((await setup.setStopBoundary("calculation_need_check")).rejection, undefined);
    for (const stage of LIGHTWEIGHT_STAGES.slice(0, stageIndex("programming_plan")))
      assert.equal((await setup.advance()).rejection, undefined, stage.id);
    const contractRequest = upstream.requests.find(request => request.stageId === "research_target_contract")!;
    assert.ok(contractRequest.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts.research_target_contract.trimEnd()));
    assert.match(contractRequest.requestText, /plausible work for the criterion-bearing core operation and required coverage, not only supporting solvers/);
    assert.match(contractRequest.requestText, /measurements, forecasts and untested guarantees/);
    assert.match(contractRequest.requestText, /analytic contribution does not require a computational prototype/);
    assert.equal(upstreamTools.count, 0);

    const body = `${LABEL}\n${original}${scenario.facts}\nNo tools or scientific validation are claimed.\n`;
    const provider = new ScriptedProvider(() => ({ text: body, finishReason: "stop" }));
    const tools = new ScriptedTools();
    const engine = await restart(root, { provider, tools, offeredTools: ["read_file", "python"] });
    assert.equal((await engine.setStopBoundary("computation_review")).rejection, undefined);
    for (const stage of segment) {
      assert.equal((await engine.advance()).rejection, undefined, stage.id);
      const delivery = await readDelivery(root, stage.id);
      assert.equal(delivery.incomplete, false);
      assert.equal(delivery.callIds.length, 1, "no mandatory computation, repair or extra call");
      assert.deepEqual(delivery.toolRoundCallIds, []);
      assert.deepEqual(delivery.files, []);
      assert.equal(await readText(root, `${stageDirectory(stage.id)}/body.md`), body);
      assert.equal(await readText(root, callPaths(delivery.callIds[0]).answer), body, "author bytes are never rewritten");
      const request = provider.requests.at(-1)!;
      assert.ok(request.requestText.includes(original));
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts[stage.id].trimEnd()));
      if (stage.id === "computation_review") {
        assert.match(request.requestText, /the lighter check does not waive the original scientific standards or turn those obligations into passes/);
        assert.match(request.requestText, /This stage does not perform the strict independent scientific review/);
      } else if (stage.id !== "program_execution") assert.match(request.requestText,
        /one decision does not waive separate accuracy, domain or coverage requirements of the original contract/);
      const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
      const contract = inventory.entries.filter(entry => entry.path === contractPath);
      assert.equal(contract.length, 1);
      assert.deepEqual([contract[0].delivery, contract[0].bytes, contract[0].sha256], ["provided", Buffer.byteLength(original), sha256(original)]);
      if (stage.id === "computation_review") {
        const entry = inventory.entries.filter(item => item.path === decisionPath);
        assert.equal(entry.length, 1, "not a reconstructed summary or duplicate identity");
        assert.deepEqual([entry[0].level, entry[0].delivery, entry[0].bytes, entry[0].sha256], [3, "path_only", Buffer.byteLength(decision), null]);
        assert.ok(request.requestText.includes(decisionPath), "the unchanged Calculation-Need Check remains available by path");
        assert.ok(!request.requestText.includes(decision), "light review does not imply the path-only decision was read");
      }
    }
    assert.equal(provider.count, 4);
    assert.deepEqual(provider.requests.map(request => request.stageId), segmentIds);
    assert.equal(tools.count, 0);
    assert.equal(await exists(root, "run/executions"), false, "scripted prose does not manufacture receipts or certificates");
    assert.equal(await readText(root, contractPath), original);
    assert.equal(await readText(root, decisionPath), decision);
    assert.equal(sha256(await readText(root, decisionPath)), sha256(decision), "original decision SHA is verified on saved bytes, not claimed for an unread path-only request");
    const state = await readState(root);
    assert.deepEqual(state.position.delivered.slice(16), segmentIds);
    assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.equal(state.position.stageId, "evidence_synthesis");
    const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
    assert.deepEqual(events.filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
    await assertInvariants(root);
    await assertRequestRecords(root, [...upstream.requests, ...provider.requests]);
  });
});
