// SYNTHETIC / NOT RESEARCH. Ordinary prose and missing scientific work are not local gates.
// This checks actual request transport and forward delivery, not scientific correctness or a model's reasoning.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths } from "../../src/lightweight/calls.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { LIGHTWEIGHT_STAGES, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, copyTask, newTask, readDelivery, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC METHOD-EVIDENCE COVERAGE FIXTURE - NOT RESEARCH";
const scenarios = [
  { name: "analytical-only", text: "This is an analytical-only result. No computational implementation, numerical certification or statistical campaign is required or performed." },
  { name: "diagnostic-only", text: "Only a supporting diagnostic exists. The core method is not implemented; no scientific decision, certification or statistical comparison was obtained." },
  { name: "core-observation-without-certification", text: "This synthetic account distinguishes a core observation from an unestablished error bound and unrun statistical validation. The dependent claim remains unresolved." },
  { name: "new-control-does-not-upgrade-old-search", text: "A synthetic refined control is a separate version. The old search was not rerun, its original failure and unresolved outputs remain, and the refined control does not validate them." },
  { name: "no-historical-receipt", text: "The historical execution receipt is not available in this task. Its execution is reported historically, not rerun or directly verified here; current code and environment are not substitutes." },
  { name: "tools-unavailable", text: "No tool is available. The planned method and its computational validation remain unexecuted. No output or completed experiment is invented." },
] as const;

const patterns: Partial<Record<StageId, RegExp[]>> = {
  programming_plan: [/Trace actual inputs through the claim-critical method to the required scientific output/i,
    /supporting solver's timing is not a measurement.*pipeline that was not run/i,
    /do not add certification or statistical experiments to a task that does not require them/i],
  program_data_preparation: [/scientific operations its actual entry point performs/i,
    /diagnostic fixture or fallback from the main method/i,
    /assigned status does not replace a scientific operation/i, /no new file or fixed response fields/i],
  computation_review: [/absence of that run.*does not show that it never ran.*missing exported original record.*provenance gap/is,
    /principal reported numbers have identifiable saved output sources/i,
    /State which original files or ranges you actually inspected/i,
    /This stage does not perform the strict independent scientific review/i,
    /the lighter check does not waive the original scientific standards or turn those obligations into passes/i],
  evidence_synthesis: [/Preserve independently supported analytical findings/i,
    /diagnostic fallback does not complete the main method or its unrun validation/i],
};

function checkSentGuidance(request: ProviderRequest): void {
  const stageTask = LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd();
  assert.ok(request.requestText.includes(stageTask), `${request.stageId}: actual request contains the current stage task`);
  for (const pattern of patterns[request.stageId] ?? []) assert.match(stageTask, pattern);
}

test("method-to-evidence coverage: six honest partial branches remain ordinary forward prose deliveries (SYNTHETIC / NOT RESEARCH)", async t => {
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\nNo real research was performed.\n` });
  const setupProvider = new ScriptedProvider(request => ({ text: `${FIXTURE}\nPreparation for ${request.stageId}; no real research or tools.\n`, finishReason: "stop" }));
  const setup = await restart(root, { provider: setupProvider, tools: new ScriptedTools() });
  for (const stage of LIGHTWEIGHT_STAGES.slice(0, stageIndex("programming_plan"))) {
    assert.equal((await setup.advance()).rejection, undefined, stage.id);
  }
  const afterCalculationNeed = await copyTask(t, { root });
  for (const scenario of scenarios) await t.test(scenario.name, async subtest => {
    const branch = await copyTask(subtest, { root: afterCalculationNeed });
    const body = `${FIXTURE}\n${scenario.text}\n`;
    const provider = new ScriptedProvider(() => ({ text: body, finishReason: "stop" }));
    const tools = new ScriptedTools();
    const engine = await restart(branch, { provider, tools, recordsSummary: generateRecordsSummary });
    for (const stage of LIGHTWEIGHT_STAGES.slice(stageIndex("programming_plan"))) {
      const result = await engine.advance();
      assert.equal(result.rejection, undefined, `${scenario.name}/${stage.id}: no scientific prose gate`);
      const delivery = await readDelivery(branch, stage.id);
      assert.equal(delivery.incomplete, false);
      assert.equal(delivery.callIds.length, 1, "no forced re-ask, prototype or additional scientific review");
      assert.equal(await readText(branch, `${stageDirectoryFor(stage.id)}/body.md`), body);
      assert.equal(await readText(branch, callPaths(delivery.callIds[0]).answer), body, "original response remains unchanged");
      assert.deepEqual(delivery.files, [], "no implicit source, receipt, result, figure or reproduction bundle is fabricated");
    }
    assert.deepEqual((await readState(branch)).machine, { kind: "flow_complete" });
    assert.deepEqual(provider.requests.map(request => request.stageId), LIGHTWEIGHT_STAGES.slice(stageIndex("programming_plan")).map(stage => stage.id));
    assert.equal(tools.count, 0, "the engine never silently performs scientific work");
    for (const request of provider.requests) checkSentGuidance(request);
    assert.deepEqual((await readJsonLines<RunEvent>(branch, "run/events.jsonl")).filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
    await assertInvariants(branch);
  });
});

function stageDirectoryFor(stage: StageId): string {
  return `stages/${String(stageIndex(stage) + 1).padStart(2, "0")}-${stage}`;
}
