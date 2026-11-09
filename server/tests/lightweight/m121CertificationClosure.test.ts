// SYNTHETIC / NOT RESEARCH. These tests check actual request transport, partial forward
// delivery and execution-version identity. They do not judge scientific claims or certify
// a numerical method. FakePrograms never launches an interpreter or contacts a provider.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { toolRoundPaths, type ToolOpRecord, type ToolRoundRecord } from "../../src/lightweight/toolRounds.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { executionPaths, type ExecutionRecord } from "../../src/lightweight/tools/python.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, newTask, readDelivery, readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC M121 CERTIFICATION CLOSURE FIXTURE - NOT RESEARCH";
const ORIGINAL_CRITERION = "SYNTHETIC ORIGINAL CRITERION: the central decision and uncertainty outputs require their original numerical acceptance condition; required statistical validation is a separate obligation.";
const PROGRAM_SEGMENT = LIGHTWEIGHT_STAGES.slice(stageIndex("programming_plan"), stageIndex("evidence_synthesis"));
const bodies: Record<string, string> = {
  programming_plan: `${FIXTURE}\n${ORIGINAL_CRITERION}\nThe retained test links its inputs to a central decision and uncertainty output. A replacement algorithm must preserve that target and criterion. No implementation or execution is claimed.\n`,
  program_data_preparation: `${FIXTURE}\nOnly a supporting diagnostic is available. It does not implement the central decision or uncertainty output. No numerical certification or statistical validation is obtained; the dependent claim remains untested. This partial preparation is handed forward.\n`,
  program_execution: `${FIXTURE}\nA replacement algorithm is implemented, but it has not been executed. The downstream decision and uncertainty operations have not consumed its outputs or been rerun. The original criterion is retained. No numerical certification or statistical validation is obtained and the dependent claim remains untested.\n`,
  computation_review: `${FIXTURE}\nThis is an honest partial review: preparation supplies a diagnostic and the replacement is implemented but unrun. Neither the downstream scientific test nor its original numerical criterion was evaluated with that version. Statistical validation and claim support are still absent. The stage can be delivered with these limitations.\n`,
};

const guidance: Partial<Record<StageId, RegExp[]>> = {
  programming_plan: [
    /claim-critical method.*required scientific output and original acceptance criterion/i,
    /proposed method change.*outputs and downstream operations.*replacement.*criterion/i,
    /do not add certification or statistical experiments to a task that does not require them/i,
  ],
  program_data_preparation: [
    /Say separately what is implemented, what was executed, what numerical certification was obtained when required, what statistical validation was performed when required, and which claim the evidence supports/i,
    /None of these facts implies the others/i,
    /algorithm is replaced.*original scientific target and acceptance criteria.*affected downstream operations/i,
    /Partial work can be handed forward honestly.*no new file or fixed response fields/i,
  ],
  program_execution: [
    /distinguish running the replacement from rerunning the dependent calculation with its outputs/i,
    /Where feasible.*retained decision test.*original criterion.*otherwise.*unresolved dependency.*claim untested/i,
  ],
  computation_review: [
    /Perform a lightweight check of the computation deliverables/i,
    /principal reported numbers have identifiable saved output sources/i,
    /This stage does not perform the strict independent scientific review/i,
    /the lighter check does not waive the original scientific standards or turn those obligations into passes/i,
  ],
};

function assertSentGuidance(request: ProviderRequest): void {
  const stageText = LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd();
  assert.ok(request.requestText.includes(stageText), "the actual request carries the whole current task text");
  for (const pattern of guidance[request.stageId] ?? []) assert.match(stageText, pattern);
}

async function checkpointAtProgramPlan(t: TestContext): Promise<string> {
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\nNo scientific result exists.\n` });
  const provider = new ScriptedProvider(request => ({
    text: `${FIXTURE}\nSynthetic upstream delivery. No scientific work was performed.\n${request.stageId === "data_contract" ? `${ORIGINAL_CRITERION}\n` : ""}`,
    finishReason: "stop",
  }));
  const engine = await restart(root, { provider, tools: new ScriptedTools() });
  assert.equal((await engine.setStopBoundary("calculation_need_check")).rejection, undefined);
  for (const stage of LIGHTWEIGHT_STAGES.slice(0, stageIndex("programming_plan")))
    assert.equal((await engine.advance()).rejection, undefined, stage.id);
  assert.equal((await readState(root)).position.stageId, "programming_plan");
  return root;
}

test("M121: four single plain partial deliveries preserve the original criterion and stop after computation review (SYNTHETIC / NOT RESEARCH)", async t => {
  const root = await checkpointAtProgramPlan(t);
  const provider = new ScriptedProvider(request => {
    assert.ok(bodies[request.stageId], "only the four program stages call this provider");
    return { text: bodies[request.stageId], finishReason: "stop" };
  });
  const tools = new ScriptedTools();
  const engine = await restart(root, { provider, tools });
  assert.equal((await engine.setStopBoundary("computation_review")).rejection, undefined);
  for (const stage of PROGRAM_SEGMENT) {
    assert.equal((await engine.advance()).rejection, undefined, stage.id);
    const delivery = await readDelivery(root, stage.id);
    assert.equal(delivery.incomplete, false, "partial science is a complete technical delivery");
    assert.equal(delivery.callIds.length, 1, "no pilot, tool request, separator or extra call is compulsory");
    assert.deepEqual(delivery.files, [], "no program, certificate or scientific output is invented");
    assert.equal(await readText(root, `${stageDirectory(stage.id)}/body.md`), bodies[stage.id]);
    assert.equal(await readText(root, callPaths(delivery.callIds[0]).answer), bodies[stage.id]);
  }
  assert.deepEqual(provider.requests.map(request => request.stageId), PROGRAM_SEGMENT.map(stage => stage.id));
  provider.requests.forEach(assertSentGuidance);
  const review = provider.requests.find(request => request.stageId === "computation_review")!;
  for (const stageId of ["programming_plan", "program_execution"])
    assert.ok(review.requestText.includes(bodies[stageId]), `${stageId}: the unmodified upstream account reaches review`);
  const preparationPath = stageDirectory("program_data_preparation") + "/body.md";
  const preparation = (await readJson<InputInventory>(root, callPaths(review.callId).inputs)).entries.find(entry => entry.path === preparationPath);
  assert.deepEqual([preparation?.level, preparation?.delivery], [3, "path_only"], "preparation remains reachable without default full reconstruction");
  assert.equal(await readText(root, preparationPath), bodies.program_data_preparation, "the original upstream account remains unchanged");
  assert.ok(review.requestText.includes(ORIGINAL_CRITERION), "the original data-contract criterion reaches review");
  assert.equal(tools.count, 0, "the controller silently performs no scientific work");
  const state = await readState(root);
  assert.deepEqual(state.position.delivered.slice(16), PROGRAM_SEGMENT.map(stage => stage.id));
  assert.equal(state.position.stageId, "evidence_synthesis");
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl"))
    .filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
  await assertInvariants(root);
});

test("M121: an old diagnostic receipt identifies its executed bytes while a replacement at the same path remains unrun (SYNTHETIC / NOT RESEARCH)", async t => {
  const root = await checkpointAtProgramPlan(t);
  const entrypoint = "working/synthetic_method.py";
  const originalCode = "# SYNTHETIC SUPPORTING DIAGNOSTIC ONLY\nprint('supporting diagnostic only')\n";
  const replacementCode = "# SYNTHETIC REPLACEMENT IMPLEMENTED BUT NOT RUN\nprint('replacement scientific operation would run here')\n";
  const diagnosticOutput = `${FIXTURE}\nSupporting diagnostic only; no numerical certification or statistical validation.\n`;
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const programs = new FakePrograms();
  programs.script = () => ({ stdout: diagnosticOutput, files: { "synthetic_diagnostic.txt": diagnosticOutput }, exit: 0 });
  const refusingFetch = (async () => { throw new Error("M121 offline fixture: no network"); }) as typeof fetch;
  const tools = new CompositeTools([new SourceTools({ cacheRoot: null, fetch: refusingFetch, retryDelaysMs: [] }), programs.tools()]);
  const provider = new ScriptedProvider(request => {
    const toolRoundAlreadyReturned = request.requestText.includes("## Tool rounds of this stage");
    if (request.stageId === "program_data_preparation" && !toolRoundAlreadyReturned)
      return { text: toolBlock([
        { tool: "write_file", path: entrypoint, content: originalCode },
        { tool: "python", entrypoint },
      ], `${FIXTURE}\nCreate and exercise only a synthetic supporting diagnostic.\n`), finishReason: "stop" };
    if (request.stageId === "program_execution" && !toolRoundAlreadyReturned)
      return { text: toolBlock([{ tool: "write_file", path: entrypoint, content: replacementCode }],
        `${FIXTURE}\nReplace the synthetic implementation without executing it or its downstream operations.\n`), finishReason: "stop" };
    const body = request.stageId === "program_data_preparation"
      ? `${FIXTURE}\nThe supporting diagnostic ran. Its receipt belongs only to the original code and diagnostic output; no certification or statistical validation was obtained.\n`
      : bodies[request.stageId];
    assert.ok(body, "only the four program stages call this provider");
    return { text: body, finishReason: "stop" };
  });
  const engine = await restart(root, { provider, tools, recordsSummary: generateRecordsSummary });
  assert.equal((await engine.setStopBoundary("computation_review")).rejection, undefined);
  let originalRecord = "", originalReceipt = "";
  let oldRun: ExecutionRecord | undefined;
  for (const stage of PROGRAM_SEGMENT) {
    const before = provider.count;
    assert.equal((await engine.advance()).rejection, undefined, stage.id);
    // advance already processes a requested tool round and the following delivery in this
    // stage. Advancing again here would incorrectly start the next stage before its checks.
    const exercised = provider.requests.slice(before);
    const hasFixtureRound = ["program_data_preparation", "program_execution"].includes(stage.id);
    assert.equal(exercised.length, hasFixtureRound ? 2 : 1);
    assert.ok(exercised.every(request => request.stageId === stage.id), "one advance must remain in the stage being checked");
    const delivery = await readDelivery(root, stage.id);
    assert.deepEqual(delivery.stageCallIds, exercised.map(request => request.callId));
    assert.deepEqual(delivery.callIds, [exercised.at(-1)!.callId], "the last call is the plain delivery");
    assert.deepEqual(delivery.toolRoundCallIds, hasFixtureRound ? [exercised[0].callId] : []);
    if (hasFixtureRound) {
      const paths = toolRoundPaths(exercised[0].callId);
      const round = await readJson<ToolRoundRecord>(root, paths.round);
      assert.equal(round.stageId, stage.id);
      assert.deepEqual(round.entries.map(entry => entry.tool), stage.id === "program_data_preparation" ? ["write_file", "python"] : ["write_file"]);
      for (const entry of round.entries) {
        assert.equal(entry.executable, true, "the fixture requests a legal offered operation");
        assert.deepEqual(entry.problems, []);
        const op = await readJson<ToolOpRecord>(root, paths.op(entry.position));
        assert.equal(op.stageId, stage.id);
        assert.equal(op.status, "result_saved");
        assert.equal(op.result?.outcome, "completed", "the actual fixture result is available before its plain delivery");
      }
      assert.ok(exercised[1].requestText.includes("## Tool rounds of this stage"), "the second request carries the actual returned tool round");
    }
    if (stage.id === "program_data_preparation") {
      const ids = await fs.readdir(path.join(root, "run", "executions"));
      assert.equal(ids.length, 1);
      oldRun = await readJson<ExecutionRecord>(root, executionPaths(ids[0]).record);
      assert.equal(oldRun.entrypointSha256, hash(originalCode));
      assert.equal(oldRun.operation.stageId, "program_data_preparation");
      assert.equal(oldRun.exitCode, 0, "successful execution remains only an execution fact");
      assert.ok(oldRun.receipt && oldRun.entrypointCopy);
      originalRecord = await readText(root, executionPaths(oldRun.execId).record);
      originalReceipt = await readText(root, oldRun.receipt);
    }
  }
  assert.ok(oldRun?.receipt && oldRun.entrypointCopy);
  assert.equal(programs.spawnCount, 1, "the replacement was written, never executed");
  assert.equal(programs.running.length, 0);
  assert.equal(await readText(root, entrypoint), replacementCode);
  assert.notEqual(hash(replacementCode), oldRun.entrypointSha256);
  assert.equal(await readText(root, oldRun.entrypointCopy.path), originalCode);
  assert.equal(await readText(root, oldRun.stdout.path), diagnosticOutput);
  const produced = oldRun.produced.find(file => file.path === "working/synthetic_diagnostic.txt");
  assert.ok(produced?.keptAt);
  assert.equal(await readText(root, produced.keptAt), diagnosticOutput);
  assert.equal(await readText(root, executionPaths(oldRun.execId).record), originalRecord, "later code does not rewrite the old execution record");
  assert.equal(await readText(root, oldRun.receipt), originalReceipt, "the original receipt keeps its original scope");
  const review = provider.requests.find(request => request.stageId === "computation_review")!;
  const inventory = await readJson<InputInventory>(root, callPaths(review.callId).inputs);
  for (const relative of [oldRun.receipt, oldRun.entrypointCopy.path, oldRun.stdout.path]) {
    const item = inventory.entries.find(entry => entry.path === relative);
    assert.deepEqual([item?.level, item?.delivery], [3, "path_only"], "original execution evidence remains reachable without being claimed as read");
    assert.ok(review.requestText.includes(relative), "the request names the retained original evidence path");
  }
  assert.ok(!review.requestText.includes(originalReceipt), "a path-only receipt is not represented as fully received");
  assert.ok(review.requestText.includes(bodies.program_execution), "the replacement's unrun account reaches review unchanged");
  assert.ok(review.requestText.includes(ORIGINAL_CRITERION));
  assert.ok(inventory.entries.some(entry => entry.path === oldRun!.entrypointCopy!.path && entry.role === "program_source" && entry.delivery === "path_only"));
  assert.ok(!inventory.entries.some(entry => entry.path === entrypoint && entry.role === "program_source" && entry.execution === oldRun!.execId),
    "the current replacement bytes are not labelled as the old run's executed source");
  provider.requests.forEach(assertSentGuidance);
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  await assertInvariants(root);
});
