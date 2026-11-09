// SYNTHETIC / NOT RESEARCH. Offline engineering regression: scripted answers and local reads only.
// This checks actual engine requests, inventories and saved outcomes, not an LLM's scientific judgement.
// A single forward run supplies private checkpoints; no research task, external service or program is run.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths, type InputEntry, type InputInventory } from "../../src/lightweight/calls.js";
import type { ActivityEntry, RunEvent } from "../../src/lightweight/events.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import type { RegistryFile } from "../../src/lightweight/researchRecords.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import { ProviderFailure, type ProviderAnswer, type ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, copyTask, exists, newTask, readDelivery, readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC SCIENTIFIC EXECUTION CLOSURE FIXTURE - NOT RESEARCH";
const OBJECTIVE = "SYNTHETIC_DC_OBJECTIVE_7adcf613: retain the smallest decisive two-case comparison and its independent critical control.";
const THRESHOLD = "SYNTHETIC_DC_THRESHOLD_34e10b98: absolute error <= 0.00073 under the original criterion; do not relax this value after seeing output.";
const contract = `${FIXTURE}\n${Array.from({ length: 48 }, (_, i) => `Synthetic context line ${i + 1}; no measurements.`).join("\n")}\n${OBJECTIVE}\n${THRESHOLD}\n`;
const contractPath = `${stageDirectory("data_contract")}/body.md`;
const PLAN = "SYNTHETIC_RETAINED_CORE_118d63: planned core comparison and independent control are still required; optional wider scans can be omitted.";
const UNRUN = "SYNTHETIC_UNRUN_CORE_273ad4: the fixture account describes input generation and a smoke check only. The retained central experiment is implemented but was not executed or scientifically validated; the critical control is unrun, so the claim remains untested.";
const FAILED = "SYNTHETIC_FAILED_CONTROL_c15a76: the synthetic critical control failed because its dependency was unavailable. It produced no usable result; the claim remains untested, not refuted by an adverse measured result.";
const ADVERSE = "SYNTHETIC_TESTED_ADVERSE_64ae28: the scripted scenario says the retained experiment and its independent control ran under the original criterion and found an adverse result. This scenario is a synthetic negative-result account, not research evidence.";
const noSciencePass = /"(?:scientific|novelty|evidence|reproducibility|independentControl)[^"]*(?:pass|accept)[^"]*"\s*:/i;
const plain = (body: string): ProviderAnswer => ({ text: `${FIXTURE}\n${body}\n`, finishReason: "stop" });
const inventoryOf = (root: string, request: ProviderRequest) => readJson<InputInventory>(root, callPaths(request.callId).inputs);
const sentFor = (provider: ScriptedProvider, stageId: StageId) => {
  const request = provider.requests.find(item => item.stageId === stageId);
  assert.ok(request, `the real engine sent ${stageId}`);
  return request;
};

function mainAnswer(request: ProviderRequest): ProviderAnswer {
  switch (request.stageId) {
    case "data_contract": return { text: contract, finishReason: "stop" };
    case "programming_plan": return plain(PLAN);
    case "program_data_preparation": return plain(`${PLAN}\n${UNRUN}\nNo program file or execution evidence was produced by this offline fixture.`);
    case "program_execution": return plain(UNRUN);
    case "computation_review": return plain(`${UNRUN}\nAn assigned success flag, successful parsing or input generation does not establish the central experiment or an independent control.`);
    case "evidence_synthesis":
    case "manuscript_draft":
    case "manuscript_review":
    case "journal_fit_review":
    case "final_report": return plain(`${UNRUN}\nThe claim stays limited to an untested plan; no numerical result is supported by this fixture.`);
    default: return plain(`Ordinary incomplete scientific account for ${request.stageId}; no calculation was performed.`);
  }
}

/** Guidance is checked only in the actual request's stage-task block, excluding supplied material. */
function assertActualGuidance(request: ProviderRequest): void {
  const task = LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd();
  assert.ok(request.requestText.includes(task), `${request.stageId}: its stage task reached the provider`);
  const patterns: Partial<Record<StageId, RegExp[]>> = {
    novelty_context_check: [/definitions, methods and results/i, /appendix or supplementary algorithm steps/i, /applicability.*cases/i],
    research_target_contract: [/main and supplementary method steps/i, /applicability.*cases planned/i],
    derivation_review: [/assumptions of imported theorems or bounds.*each case/i, /valid special case does not validate the rest/i],
    programming_plan: [/not included or not yet read.*not obtained or unusable/i, /recover.*earlier deliveries or input files.*Data Contract/is,
      /recorded criteria.*guessed values/i, /criteria now.*before any result is seen/is],
    program_data_preparation: [/recover.*specifications.*earlier deliveries or input files.*before calling them missing/i,
      /planned, implemented, executed and validated/i, /smallest still-required claim-deciding test.*critical control/i,
      /Smoke checks and input generation do not replace that experiment/i, /recorded accuracy criterion.*without silently relaxing/i,
      /actual dependency or stopping reason/i, /conditional extension.*independent core work/i],
    program_execution: [/smallest retained claim-deciding test.*critical control/i, /entry points and scientific steps/i,
      /preparation, parsing and a smoke check alone do not complete the experiment/i,
      /original criterion and unresolved claim.*without inventing a pass/i, /actual reason.*unrun/i,
      /bounded next work.*scientific decision/i, /specific dependency or implementation gap, scoped cost or risk/i,
      /unfinished core work.*optional extensions/i, /Remaining allowance need not be exhausted/i],
    computation_review: [/not executed.*failed or did not converge.*ran and gave an adverse result.*only the last/is,
      /unexecuted or failed procedures leave the claim unresolved/i,
      /Start with the account in Program Execution, the applicable Programming Plan and the contracts/i,
      /A successful exit or a consistently written report does not establish scientific correctness/i,
      /This stage does not perform the strict independent scientific review/i,
      /Preserve any previously recorded scientific limitation or unmet criterion/i,
      /within the existing rounds and budget.*identify the gap and deliver the useful check and its limits/is],
  };
  for (const pattern of patterns[request.stageId] ?? []) assert.match(task, pattern, `${request.stageId}: ${pattern}`);
}

async function assertMaterial(root: string, request: ProviderRequest, relative: string, text: string, expectedLevel?: 2 | 3): Promise<InputEntry> {
  const inventory = await inventoryOf(root, request);
  assert.equal(inventory.schemaVersion, 1);
  const entries = inventory.entries.filter(entry => entry.path === relative);
  assert.equal(entries.length, 1, `${request.stageId}: ${relative} is inventoried once`);
  const entry = entries[0];
  assert.equal(entry.delivery, "provided", `${request.stageId}: the material is supplied complete`);
  if (expectedLevel !== undefined) assert.equal(entry.level, expectedLevel);
  assert.equal(entry.bytes, Buffer.byteLength(text));
  assert.equal(entry.sha256, createHash("sha256").update(text).digest("hex"));
  assert.ok(request.requestText.includes(text), `${request.stageId}: the authoritative bytes reach the provider`);
  return entry;
}

async function assertPlainForward(root: string, provider: ScriptedProvider, first: StageId, explicitToolCalls = 0): Promise<void> {
  const stages = LIGHTWEIGHT_STAGES.slice(stageIndex(first));
  const state = await readState(root);
  assert.equal(state.schemaVersion, 1);
  assert.deepEqual(state.machine, { kind: "flow_complete" });
  assert.deepEqual(state.position.delivered, LIGHTWEIGHT_STAGES.map(stage => stage.id));
  const calls = provider.requests.map(request => request.stageId);
  assert.deepEqual(calls, stages.flatMap(stage => stage.id === "program_execution" && explicitToolCalls ? [stage.id, stage.id] : [stage.id]),
    "ordinary forward deliveries require no additional science call, continuation or re-ask");
  assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
  const activities = await readJsonLines<ActivityEntry>(root, "run/activity.jsonl");
  assert.equal(activities.filter(entry => entry.kind === "tool_round").length, explicitToolCalls);
  if (explicitToolCalls === 0) assert.deepEqual(activities.filter(entry => entry.kind === "tool_operation"), []);
  assert.deepEqual(activities.filter(entry => ["continuation", "wrap_up"].includes(entry.kind)), []);
  assert.doesNotMatch(JSON.stringify(state), noSciencePass);
  assert.doesNotMatch(JSON.stringify(await readJson<RegistryFile>(root, "run/registry.json")), noSciencePass);
  for (const stage of stages) {
    const delivery = await readDelivery(root, stage.id);
    assert.equal(delivery.schemaVersion, 1);
    assert.equal(delivery.incomplete, false, `${stage.id}: scientific incompleteness is an ordinary received delivery`);
    assert.equal(delivery.callIds.length, 1);
    assert.equal(delivery.researchNote.givenSeparately, false, `${stage.id}: no mandatory answer field`);
    assert.equal(delivery.issuesAndRevisions.givenSeparately, false);
    assert.deepEqual(delivery.files, [], `${stage.id}: no invented file or implied reproduction work`);
    assert.doesNotMatch(JSON.stringify(delivery), noSciencePass, `${stage.id}: delivery is not scientific acceptance`);
    assertActualGuidance(sentFor(provider, stage.id));
  }
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
}

test("scientific execution closure transports retained objectives and outcome boundaries through the real offline engine (SYNTHETIC / NOT RESEARCH)", async t => {
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\nNo research or calculation has been performed.\n` });
  let beforePlan = "", beforePreparation = "", beforeExecution = "";

  await t.test("Data Contract objective and fixed threshold reach stages 17–20 in full; plain untested work reaches completion without implicit tools or gates", async () => {
    const provider = new ScriptedProvider(mainAnswer);
    const tools = new ScriptedTools();
    const engine = await restart(root, { provider, tools, offeredTools: ["read_file"], recordsSummary: generateRecordsSummary });
    for (const stage of LIGHTWEIGHT_STAGES) {
      const result = await engine.advance();
      assert.equal(result.rejection, undefined, `${stage.id}: no scientific gate`);
      assert.equal(result.view.position?.delivered.at(-1), stage.id);
      if (stage.id === "calculation_need_check") beforePlan = await copyTask(t, { root });
      if (stage.id === "programming_plan") beforePreparation = await copyTask(t, { root });
      if (stage.id === "program_data_preparation") beforeExecution = await copyTask(t, { root });
    }
    assert.equal(tools.count, 0, "guidance does not itself execute a tool");
    await assertPlainForward(root, provider, "reference_intake");
    assert.equal(await readText(root, contractPath), contract);
    for (const stageId of ["programming_plan", "program_data_preparation", "program_execution", "computation_review"] as const) {
      const request = sentFor(provider, stageId);
      await assertMaterial(root, request, contractPath, contract, stageId === "computation_review" ? 2 : 3);
      assert.ok(request.requestText.includes(OBJECTIVE) && request.requestText.includes(THRESHOLD), `${stageId}: objective and threshold are actually supplied`);
    }
    await assertMaterial(root, sentFor(provider, "program_data_preparation"), `${stageDirectory("programming_plan")}/body.md`, plain(PLAN).text, 2);
    await assertMaterial(root, sentFor(provider, "computation_review"), `${stageDirectory("program_execution")}/body.md`, plain(UNRUN).text, 2);
    for (const stageId of ["evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"] as const)
      assert.ok(sentFor(provider, stageId).requestText.includes(UNRUN), `${stageId}: input generation and smoke completion never erase the unrun core account`);
    assert.equal(await exists(root, "run/executions"), false, "the prose fixture generated no execution evidence");
  });

  for (const shape of ["reduced", "paths"] as const) await t.test(`${shape} request lists the retained contract and honestly records what the explicit local read supplies`, async () => {
    assert.ok(beforePlan);
    const branch = await copyTask(t, { root: beforePlan });
    const source = new SourceTools({ cacheRoot: null, fetch: async () => { assert.fail("SYNTHETIC / NOT RESEARCH: network must never be called"); } });
    const tools = new ScriptedTools(operation => source.execute(operation));
    let rejections = shape === "reduced" ? 1 : 2;
    let asked = false;
    const provider = new ScriptedProvider(request => {
      if (rejections-- > 0) throw new ProviderFailure("context_rejected", "SYNTHETIC local length rejection; no external call", 413, { localRefusal: true });
      if (!asked) { asked = true; return plain(toolBlock([{ tool: "read_file", path: contractPath }], `${FIXTURE}\nRecover the already recorded criterion before calling it missing.\n`)); }
      assert.ok(request.requestText.includes(OBJECTIVE) && request.requestText.includes(THRESHOLD), "the real short read_file result reached the next provider request, including at paths");
      return plain("The recorded objective and unchanged threshold were recovered. The retained test remains planned, not executed; no substitute criterion is supplied.");
    });
    const engine = await restart(branch, { provider, tools, offeredTools: ["read_file"], recordsSummary: generateRecordsSummary });
    assert.equal((await engine.advance()).rejection, undefined);
    const requests = provider.requests;
    assert.equal(requests.length, (shape === "reduced" ? 1 : 2) + 2, "only injected rejections and the explicit read add calls");
    const listed = requests.at(-2)!;
    const inventory = await inventoryOf(branch, listed);
    assert.equal(inventory.requestShape, shape);
    const entry = inventory.entries.find(item => item.path === contractPath)!;
    assert.deepEqual([entry.level, entry.delivery], [3, "path_only"]);
    assert.ok(listed.requestText.includes(contractPath));
    assert.ok(!listed.requestText.includes(OBJECTIVE) && !listed.requestText.includes(THRESHOLD), "path-only delivery never pretends to provide criteria");
    assert.match(listed.requestText.slice(listed.requestText.indexOf("## Materials not provided complete")), /read_file/);
    assert.equal(tools.count, 1);
    assert.deepEqual(tools.operations.map(op => [op.tool, op.params.path]), [["read_file", contractPath]]);
    const record = await readJson<ToolOpRecord>(branch, toolRoundPaths(listed.callId).op(1));
    assert.equal(record.result?.outcome, "completed");
    assert.ok(record.result?.outputPath);
    const recovered = await readText(branch, record.result.outputPath);
    assert.ok(recovered.includes(OBJECTIVE) && recovered.includes(THRESHOLD));
    const supplemental = await inventoryOf(branch, requests.at(-1)!);
    assert.equal(supplemental.requestShape, shape, "a tool supplemental request keeps the current shrink shape");
    const outputEntry = supplemental.entries.find(item => item.path === record.result!.outputPath);
    assert.equal(outputEntry?.delivery, "provided", "the inventory certifies transport of these original read bytes, not scientific acceptance");
    assert.ok(supplemental.entries.filter(item => item.role === "tool_output").every(item => item.delivery === "provided"));
    assert.equal((await readDelivery(branch, "programming_plan")).incomplete, false);
    assert.equal((await readState(branch)).position.stageId, "program_data_preparation");
    assertActualGuidance(listed);
    await assertInvariants(branch);
    await assertRequestRecords(branch, requests);
  });

  await t.test("preparation recovers an existing task specification through allowed local reads; a genuinely absent file remains unavailable without invented values", async () => {
    assert.ok(beforePreparation);
    const branch = await copyTask(t, { root: beforePreparation });
    const absent = "working/SYNTHETIC-unavailable-control-specification.md";
    const source = new SourceTools({ cacheRoot: null, fetch: async () => { assert.fail("SYNTHETIC / NOT RESEARCH: network must never be called"); } });
    const tools = new ScriptedTools(operation => source.execute(operation));
    const provider = new ScriptedProvider((request, number) => {
      if (number === 1) return plain(toolBlock([{ tool: "read_file", path: contractPath }, { tool: "read_file", path: absent }], `${FIXTURE}\nRecover recorded task evidence and check the named missing extension.\n`));
      assert.ok(request.requestText.includes(OBJECTIVE) && request.requestText.includes(THRESHOLD));
      assert.ok(request.requestText.includes(absent));
      return plain("The existing core specification was recovered with its original criterion. The optional control extension file was not obtained; its values remain unavailable. The core remains planned; no program was implemented or executed and no criterion was guessed.");
    });
    const definition = LIGHTWEIGHT_FLOW.materials.program_data_preparation;
    const engine = await restart(branch, { provider, tools, offeredTools: ["read_file"], recordsSummary: generateRecordsSummary,
      materials: { program_data_preparation: { ...definition, level3: definition.level3.map(item => item.stage === "data_contract" ? { ...item, provide: "path" } : item) } } });
    assert.equal((await engine.advance()).rejection, undefined);
    const first = provider.requests[0];
    assert.equal((await inventoryOf(branch, first)).entries.find(item => item.path === contractPath)?.delivery, "path_only");
    assert.ok(!first.requestText.includes(OBJECTIVE) && !first.requestText.includes(THRESHOLD));
    assert.equal(provider.count, 2);
    assert.equal(tools.count, 2);
    const records = await Promise.all([1, 2].map(position => readJson<ToolOpRecord>(branch, toolRoundPaths(first.callId).op(position))));
    assert.deepEqual(records.map(record => record.result?.outcome), ["completed", "failed"]);
    assert.match(records[1].result!.summary, /not found|does not exist|ENOENT/i);
    assert.equal(records[1].result?.outputPath, undefined, "unavailable data has no made-up output");
    assert.equal(await exists(branch, absent), false);
    assert.deepEqual((await readDelivery(branch, "program_data_preparation")).files, []);
    assert.equal((await readState(branch)).position.stageId, "program_execution", "missing optional work does not create a gate");
    assertActualGuidance(first);
    await assertInvariants(branch);
    await assertRequestRecords(branch, provider.requests);
  });

  for (const [label, account] of [
    ["partial local success with a scoped deferral reason", "The synthetic account describes a useful local fallback only. Its summary says success=true, but the retained objective is unavailable and the critical control was not run. The unfinished core needs a different implementation; no representative cost pilot measures its cost. Optional wider scans are deferred. Remaining allowance is not claimed to be exhausted; the original criterion and unresolved claim stay unchanged."],
    ["freely worded unrun work without a detailed explanation", "Some inputs were checked; the main comparison and control were not run. I cannot support the central claim. No reason or fixed heading is supplied separately."],
  ] as const) await t.test(`${label} remains an ordinary forward delivery with unused allowance and no implicit work`, async () => {
    assert.ok(beforeExecution);
    const branch = await copyTask(t, { root: beforeExecution });
    const provider = new ScriptedProvider(() => plain(account));
    const tools = new ScriptedTools();
    const engine = await restart(branch, { provider, tools, offeredTools: ["python", "read_file"], recordsSummary: generateRecordsSummary });
    assert.equal((await engine.setRequestLimit(35)).rejection, undefined);
    for (const stage of LIGHTWEIGHT_STAGES.slice(stageIndex("program_execution"))) assert.equal((await engine.advance()).rejection, undefined, stage.id);
    const review = sentFor(provider, "computation_review");
    await assertMaterial(branch, review, `${stageDirectory("program_execution")}/body.md`, plain(account).text, 2);
    for (const stage of LIGHTWEIGHT_STAGES.slice(stageIndex("computation_review"))) {
      assert.ok(sentFor(provider, stage.id).requestText.includes(account), `${stage.id}: the freely worded scope is supplied unchanged`);
      assert.equal(await readText(branch, (await readDelivery(branch, stage.id)).bodyPath), plain(account).text);
    }
    const usage = await readUsage(new FileRunStore(branch));
    assert.equal(usage.calls.sent, LIGHTWEIGHT_STAGES.length, "the original calls and the seven forward deliveries are all counted");
    assert.ok(usage.calls.sent < 35, "unused allowance is not forced to be spent");
    assert.equal(tools.count, 0, "guidance adds no implicit execution, control or retry");
    assert.equal(await exists(branch, "run/executions"), false, "a scripted success flag is not an execution receipt");
    await assertPlainForward(branch, provider, "program_execution");
  });

  for (const [outcome, account] of [["failed", FAILED], ["completed", ADVERSE]] as const) await t.test(`synthetic ${outcome} control and its stated scientific boundary survive computation review, synthesis and final delivery`, async () => {
    assert.ok(beforeExecution);
    const branch = await copyTask(t, { root: beforeExecution });
    // A fake executor records the chosen outcome; no interpreter or research program is launched.
    const tools = new ScriptedTools(() => ({ outcome, summary: `${FIXTURE}\n${account}`, ...(outcome === "completed" ? { output: `${FIXTURE}\n${account}\n` } : {}) }));
    const provider = new ScriptedProvider((request, number) => {
      if (number === 1) return plain(toolBlock([{ tool: "python", entrypoint: "working/SYNTHETIC-never-launched-control.py" }], `${FIXTURE}\nScripted tool-outcome fixture only.\n`));
      if (request.stageId === "program_execution") assert.ok(request.requestText.includes(account), "the saved synthetic outcome reached the continuation of the stage");
      return plain(`${account}\nThe retained objective and original criterion stay in effect. This offline fixture establishes no research result.`);
    });
    const engine = await restart(branch, { provider, tools, offeredTools: ["python"], recordsSummary: generateRecordsSummary });
    for (const stage of LIGHTWEIGHT_STAGES.slice(stageIndex("program_execution"))) assert.equal((await engine.advance()).rejection, undefined, stage.id);
    assert.equal(tools.count, 1, "only the explicit synthetic control operation is dispatched");
    const record = await readJson<ToolOpRecord>(branch, toolRoundPaths(provider.requests[0].callId).op(1));
    assert.equal(record.result?.outcome, outcome, "the recorded control failure is never promoted to a completed operation");
    if (outcome === "failed") assert.equal(record.result?.outputPath, undefined);
    else assert.equal(await readText(branch, record.result!.outputPath!), `${FIXTURE}\n${account}\n`);
    for (const stageId of ["computation_review", "evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"] as const) {
      const request = sentFor(provider, stageId);
      assert.ok(request.requestText.includes(account), `${stageId}: the actual upstream outcome account is retained`);
      const body = await readText(branch, (await readDelivery(branch, stageId)).bodyPath);
      assert.ok(body.includes(account));
      assert.ok(!body.includes(outcome === "failed" ? ADVERSE : FAILED), `${stageId}: the failed-control and tested-adverse scenarios are never interchanged`);
    }
    const review = sentFor(provider, "computation_review");
    await assertMaterial(branch, review, `${stageDirectory("program_execution")}/body.md`, plain(`${account}\nThe retained objective and original criterion stay in effect. This offline fixture establishes no research result.`).text, 2);
    assertActualGuidance(review);
    assert.equal(await exists(branch, "run/executions"), false, "a fake tool result is not a real program execution receipt");
    await assertPlainForward(branch, provider, "program_execution", 1);
  });
});
