// SYNTHETIC / NOT RESEARCH. These tests check sent guidance and unchanged forward transport,
// not numerical validity, scientific sufficiency or the reasoning of an actual model.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths } from "../../src/lightweight/calls.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, copyTask, newTask, readDelivery, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC CERTIFICATION COMPUTABILITY FIXTURE - NOT RESEARCH";
const patterns: Partial<Record<StageId, RegExp[]>> = {
  programming_plan: [
    /one decision does not waive separate accuracy, domain or coverage requirements of the original contract/i,
    /When numerical certification is required.*original acceptance margin.*combined error budget/i,
    /dominant bound components.*actual controls.*fixed error floor/i,
    /forecast the work needed.*distinguishing that forecast from measured cost/i,
    /valid coarse enclosure can suffice.*margin already decides/i,
    /bounded representative prototype.*core operation.*criterion-bearing error assessment/i,
    /If the forecast is unworkable.*revise the method or narrow.*preserving the original criterion/i,
    /do not add certification or statistical experiments to a task that does not require them/i,
  ],
  program_data_preparation: [
    /one decision does not waive separate accuracy, domain or coverage requirements of the original contract/i,
    /When certification is required.*controls.*dominant error components.*implemented combined bound.*original decision margin/i,
    /arithmetic precision cannot repair a fixed discretization or solver bound/i,
    /existing suitable run.*when needed and offered.*bounded core pilot/i,
    /bound too loose to decide.*rather than replacing it with an easier fixture/i,
    /valid coarse enclosure need not be tightened.*original decision criterion/i,
    /No separate file or fixed format is needed/i,
  ],
  computation_review: [
    /Perform a lightweight check of the computation deliverables/i,
    /principal reported numbers have identifiable saved output sources/i,
    /This stage does not perform the strict independent scientific review/i,
    /the lighter check does not waive the original scientific standards or turn those obligations into passes/i,
    /Preserve any previously recorded scientific limitation or unmet criterion/i,
  ],
};

function checkActualRequest(request: ProviderRequest): void {
  const stageText = LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd();
  assert.ok(request.requestText.includes(stageText), `${request.stageId}: full current task text reaches the actual synthetic request`);
  for (const pattern of patterns[request.stageId] ?? []) assert.match(stageText, pattern);
}

test("certification computability guidance: incomplete certification and analytical-only work still hand forward unchanged (SYNTHETIC / NOT RESEARCH)", async t => {
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\nNo scientific result exists.\n` });
  const setupProvider = new ScriptedProvider(() => ({ text: `${FIXTURE}\nSynthetic upstream delivery; no scientific work.\n`, finishReason: "stop" }));
  const setup = await restart(root, { provider: setupProvider, tools: new ScriptedTools() });
  for (const stage of LIGHTWEIGHT_STAGES.slice(0, stageIndex("programming_plan"))) {
    assert.equal((await setup.advance()).rejection, undefined, stage.id);
  }
  const checkpoint = await copyTask(t, { root });
  const cases = [
    { name: "required-certification-incomplete", body: "The original criterion is retained. The implemented bound is too loose and the cost forecast is not a measurement. No core pilot was run; the dependent claim remains unresolved. No tools are requested." },
    { name: "analytical-only-no-certification", body: "This is analytical-only work; no numerical certification or statistical experiment is required. No program, pilot, numerical bound or execution exists. No tools are requested." },
  ];
  for (const scenario of cases) await t.test(scenario.name, async subtest => {
    const branch = await copyTask(subtest, { root: checkpoint });
    const body = `${FIXTURE}\n${scenario.body}\n`;
    const provider = new ScriptedProvider(() => ({ text: body, finishReason: "stop" }));
    const tools = new ScriptedTools();
    const engine = await restart(branch, { provider, tools });
    const segment = LIGHTWEIGHT_STAGES.slice(stageIndex("programming_plan"), stageIndex("evidence_synthesis"));
    for (const stage of segment) {
      assert.equal((await engine.advance()).rejection, undefined, stage.id);
      const delivery = await readDelivery(branch, stage.id);
      assert.equal(delivery.incomplete, false, "plain partial science is not a local technical incompletion");
      assert.equal(delivery.callIds.length, 1, "guidance adds no compulsory pilot, re-ask or review call");
      assert.deepEqual(delivery.files, [], "no output, program, certificate or bound is locally invented");
      assert.equal(await readText(branch, `${stageDirectory(stage.id)}/body.md`), body);
      assert.equal(await readText(branch, callPaths(delivery.callIds[0]).answer), body, "original response is never rewritten");
    }
    assert.equal((await readState(branch)).position.stageId, "evidence_synthesis");
    assert.deepEqual(provider.requests.map(request => request.stageId), segment.map(stage => stage.id));
    provider.requests.forEach(checkActualRequest);
    assert.equal(tools.count, 0, "no scientific work is silently performed by a local test or controller");
    assert.deepEqual((await readJsonLines<RunEvent>(branch, "run/events.jsonl"))
      .filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
    await assertInvariants(branch);
  });
});
