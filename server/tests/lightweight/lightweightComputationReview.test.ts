// SYNTHETIC / NOT RESEARCH. Actual engine, file tools, records summary and raw
// provider boundary; FakePrograms replaces the interpreter. No real model runs.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { stageDirectory } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ProviderAnswer } from "../../src/lightweight/types.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readJson } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M282 LIGHTWEIGHT DELIVERY CHECK / NOT RESEARCH";
const STRICT_RUNTIME = "If read_file is still offered and further reading is needed for this review";
const reader = () => new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("This fixture cannot fetch") });

for (const [seed, failedProgram] of [["label_rows", false], ["amount_rows", true]] as const) {
  test(`M282 ${seed}: lightweight20 checks a supplied result's provenance and limitation without requiring all-source review`, async t => {
    const { root } = await newTask(t, { researchNote: FIXTURE, roundCap: 3 }), store = new FileRunStore(root);
    const sourcePath = `working/${seed}.py`, dataPath = `working/${seed}.json`;
    const opaqueSource = `${FIXTURE}\nSOURCE_BODY_NOT_REQUIRED_BY_DEFAULT\n` + "# optional auxiliary source remains available by path\n".repeat(200);
    const data = JSON.stringify({ fixture: seed, suppliedBy: "model write_file", value: failedProgram ? 17 : 47 }) + "\n";
    const programs = new FakePrograms();
    programs.script = () => ({ exit: 1, stdout: `${FIXTURE} neutral support run\n`, stderr: "SYNTHETIC_INPUT_UNAVAILABLE\n" });
    let reviewRequests = 0;
    const upstreamBefore = new Map<string, string>();
    const provider: ScriptedProvider = new ScriptedProvider(async (request): Promise<ProviderAnswer> => {
      if (request.stageId === "program_data_preparation" && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([{ tool: "write_file", path: sourcePath, content: opaqueSource },
          { tool: "write_file", path: dataPath, content: data }]), finishReason: "stop" };
      if (request.stageId === "program_execution" && failedProgram && !request.requestText.includes("## Tool rounds of this stage"))
        return { text: toolBlock([{ tool: "python", entrypoint: sourcePath }]), finishReason: "stop" };
      if (request.stageId === "program_execution") return { text: structuredAnswer({
        body: `${FIXTURE}\nClaimed example value: ${failedProgram ? 23 : 47}.\nThe JSON file was model-written; ${failedProgram ? "the supporting run failed" : "no program was executed"}.\n`,
        note: `${FIXTURE}\nScientific review, numerical certification and original-software reproduction have not been performed.\n`,
      }), finishReason: "stop" };
      if (request.stageId !== "computation_review") return syntheticAnswer(request);
      reviewRequests++;
      const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
      assert.equal(await store.readText(callPaths(request.callId).request), request.requestText);
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.stageTexts.computation_review.trimEnd()));
      assert.ok(!request.requestText.includes(STRICT_RUNTIME));
      assert.ok(!request.requestText.includes(LIGHTWEIGHT_FLOW.commonTexts["review-criteria"].trimEnd()));
      const previous = await store.readText(`${stageDirectory("program_execution")}/body.md`);
      assert.ok(request.requestText.includes(previous), "the actual delivered account is present for a lightweight consistency check");
      const source = inventory.entries.find(entry => entry.path === sourcePath)!;
      assert.equal(source.delivery, "path_only"); assert.ok(request.requestText.includes(sourcePath));
      assert.ok(!request.requestText.includes(opaqueSource), "optional source is not silently expanded into a full-code review");
      const summary = inventory.entries.find(entry => entry.role === "records_summary")!;
      assert.equal(summary.delivery, "provided");
      const summaryBody = await store.readText(summary.path);
      assert.ok(request.requestText.includes(summaryBody));
      if (failedProgram) assert.match(summaryBody, /failed/);
      if (reviewRequests === 1) {
        for (const file of [sourcePath, dataPath, `${stageDirectory("program_execution")}/body.md`]) upstreamBefore.set(file, await store.readText(file));
        return { text: toolBlock([{ tool: "read_file", path: dataPath }]), finishReason: "stop" };
      }
      assert.equal(reviewRequests, 2);
      const outputs = inventory.entries.filter(entry => entry.role === "tool_output" && entry.delivery === "provided");
      assert.ok(outputs.length > 0);
      assert.ok(request.requestText.includes(failedProgram ? '"value":17' : '"value":47'), "the spot-check reads actual saved result bytes");
      return { text: structuredAnswer({ body: `${FIXTURE}\nDelivery and source check only. ${failedProgram ? "The claimed value23 differs from saved17; the support run failed." : "The saved47 agrees with the reported value; it is model-written, not a computed result."}\n`,
        issues: ["Strict scientific review, numerical error certification and journal suitability remain unassessed.\n"],
        note: `${FIXTURE}\nRetain the provenance and unresolved limitations.\n` }), finishReason: "stop" };
    });
    const engine = await LightweightEngine.open(root, { provider, tools: new CompositeTools([reader(), programs.tools()]), recordsSummary: generateRecordsSummary });
    await engine.setStopBoundary("computation_review"); await engine.setAuto(true);
    const final = await engine.runAuto(100);
    assert.deepEqual(final.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.ok(final.view.position);
    assert.equal(final.view.position.stageId, "evidence_synthesis");
    assert.equal(reviewRequests, 2); assert.equal(programs.spawnCount, failedProgram ? 1 : 0); assert.equal(programs.running.length, 0);
    assert.equal((await store.readState()).openCall, null);
    for (const [file, body] of upstreamBefore) assert.equal(await store.readText(file), body, "the review did not rewrite its upstream scientific artifacts");
    assert.ok(provider.requests.every(request => request.stageId !== "evidence_synthesis"));
    await assertRequestRecords(root, provider.requests);
  });
}

test("M282 lightweight20 does not remove the existing source-and-output review instruction from stages15 and23", async t => {
  const { root } = await newTask(t, { researchNote: FIXTURE });
  const observed = new Set<string>();
  const provider = new ScriptedProvider(request => {
    if (["derivation_review", "manuscript_review"].includes(request.stageId)) {
      observed.add(request.stageId);
      assert.ok(request.requestText.includes(STRICT_RUNTIME));
      assert.ok(request.requestText.includes(LIGHTWEIGHT_FLOW.commonTexts["review-criteria"].trimEnd()));
    }
    if (request.stageId === "computation_review") {
      assert.ok(!request.requestText.includes(STRICT_RUNTIME));
      assert.ok(!request.requestText.includes(LIGHTWEIGHT_FLOW.commonTexts["review-criteria"].trimEnd()));
    }
    return syntheticAnswer(request);
  });
  const engine = await LightweightEngine.open(root, { provider, tools: reader() });
  await engine.setStopBoundary("manuscript_review"); await engine.setAuto(true);
  assert.deepEqual((await engine.runAuto(100)).view.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.deepEqual([...observed].sort(), ["derivation_review", "manuscript_review"]);
  await assertRequestRecords(root, provider.requests);
});
