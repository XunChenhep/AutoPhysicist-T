// Generic upstream contribution planning regression.
// SYNTHETIC / NOT RESEARCH. Checks production guidance, saved bytes and ordinary forward transport,
// not an AI's scientific judgement, actual source reading, originality or numerical success.
// Constructed upstream records have no model calls. No scientific program or external source is used.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { writeRegistry, type DeliveryRecord } from "../../src/lightweight/commit.js";
import type { ActivityEntry, RunEvent } from "../../src/lightweight/events.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { sha256 } from "../../src/lightweight/materials.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, callIdsOnDisk, exists, newTask, readDelivery,
  readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const LABEL = "SYNTHETIC M132 UPSTREAM CONTRIBUTION PLANNING - NOT RESEARCH";
const plain = (text: string) => `${LABEL}\n${text}\n`;
const noSciencePass = /"(?:scientific|originality|novelty|evidence)[^"]*(?:pass|accept)[^"]*"\s*:/i;
const ideaSegment = LIGHTWEIGHT_STAGES.slice(stageIndex("literature_survey"), stageIndex("data_need_check"));

// Reviewed addition fragments: synchronize with the source patch before normal flow generation.
// These assert author guidance in the stage-task block, never required fields in an answer.
const EXPECTED: Partial<Record<StageId, readonly RegExp[]>> = {
  novelty_context_check: [
    /identify the relevant result or method and its location/i,
    /what is observed or supplied/i,
    /a difference in conditions alone establishes neither novelty nor equivalence/i,
  ],
  idea_confirmation: [
    /An application of an existing method can still add a useful result/i,
    /keep the contribution provisional/i,
  ],
  research_target_contract: [
    /connect the strongest applicable result or method, what its actual application or ordinary composition under the same premises already implies, the useful addition that remains, and the smallest evidence/i,
    /before execution/i,
    /The smallest test still meets the original criterion and required coverage/i,
    /an analytical claim need not take on an unrelated computational, design or statistical requirement/i,
  ],
  calculation_need_check: [
    /Extra solver checks or finer grids do not complete an unresolved analytical comparison/i,
    /neither a successful program exit nor numerical agreement establishes originality by itself/i,
    /not an automatic retry or technical pause/i,
  ],
};

const cases = [
  {
    name: "quadrature comparator has titles and a directory but no examined argument",
    literature: "Only a synthetic quadrature title, identifier and section directory are available. No relevant definition, error theorem or method argument was read. Acquisition is not claimed as reading.",
    candidate: "A toy integration application is proposed. Its claimed methodological increment is conditional because the closest original argument has not been examined.",
    comparison: "The synthetic title and directory do not establish either overlap or a useful difference. The closest error theorem and its assumptions remain unexamined; originality is unresolved, not disproved.",
    selection: "Keep a conditional integration application or limited research report. The smallest useful next comparison is the relevant original error statement and its applicability, not a larger numerical scan.",
    plan: "The retained deliverable is a conditional toy integration report. No novel method is established. Original-text comparison remains missing; no compulsory download, tool request or numerical pilot is asserted.",
  },
  {
    name: "inverse-filter assumptions and observation maps differ without establishing novelty",
    literature: "The synthetic comparator concerns noiseless complete filter histories under known initial conditions; this fixture reports those conditions as supplied, not independently read by this test.",
    candidate: "The toy candidate uses only two compressed observations and leaves an initial condition unknown. This different inverse setting is not yet a useful result beyond the comparator.",
    comparison: "Different assumptions and an observation operator do not alone establish novelty or make the existing theorem irrelevant. A compatible-domain comparison and a concrete useful consequence remain missing.",
    selection: "Retain the question conditionally. The smallest falsifier would show that the supposed consequence already follows from the comparator under the proposed observation map; that comparison has not been performed.",
    plan: "Freeze only a conditional inverse-filter question and the missing compatibility comparison. No general nonidentifiability theorem, new algorithm, numerical advantage or publication claim is supported.",
  },
  {
    name: "known two-state model application can become an honest narrow report",
    literature: "A synthetic two-state transition model and its elementary solution are already known. No priority or new-method claim follows from applying that model again.",
    candidate: "Use the known model in a toy worked example. The candidate is an application with explicit conventions, not a claim of new transition dynamics.",
    comparison: "The retained formulas overlap the known model. No nontrivial methodological addition was established; the example can still have a limited explanatory purpose.",
    selection: "Choose an openly narrow application report rather than force an originality claim. Its scope and modest expected result position are stated without treating the mathematics as invalid.",
    plan: "Retain the known-model example and its declared analytical explanation only. No new physical discovery, design optimization, statistical experiment or journal readiness is claimed or required.",
  },
  {
    name: "a graph-algorithm numerical advantage needs claim-matched decisive evidence",
    literature: "The synthetic baseline computes a graph quantity on a specified input class. This fixture has no actual baseline execution or timing record.",
    candidate: "A toy alternative is proposed to reduce work while returning the same quantity under the original correctness tolerance and input class.",
    comparison: "The proposed resource advantage remains untested. Extra decimal digits or a larger input scan alone would not compare correctness and resource use against the baseline.",
    selection: "Select the conditional advantage claim with its smallest decisive comparison: the same declared problem, correctness requirement and resource accounting for both routes. No experiment has run.",
    plan: "Retain a conditional graph-algorithm advantage claim. Its minimal evidence is a matched correctness and resource comparison; no lower tolerance, easier baseline or unrelated statistical certification is substituted.",
  },
  {
    name: "exit-zero and repeated scalar-ODE precision narratives do not establish an increment",
    literature: "A synthetic scalar-ODE solution is already available. The fixture contains no execution receipt, program output or newly read source theorem.",
    candidate: "The proposed check would reproduce that known solution. A narrative about successful process exit and finer resolution is not an originality comparison.",
    comparison: "A hypothetical exit-zero account and repeated precision diagnostics would concern execution or numerical agreement, not whether the contribution goes beyond the closest analytical result. That comparison remains open.",
    selection: "Keep the proposed reproduction limited and conditional. Do not promote the process narrative to executed evidence, a new method or a valid negative originality finding.",
    plan: "The toy scalar-ODE comparison is unexecuted and its increment unestablished. No receipt is fabricated, no automatic refinement is requested, and further precision is not labelled the missing analytical comparison.",
  },
  {
    name: "an analytical identity does not acquire unrelated design or statistical obligations",
    literature: "The synthetic closest work states an elementary combinatorial identity on a finite declared domain. No numerical or statistical acceptance experiment is part of this toy question.",
    candidate: "A restricted analytical explanation is proposed. Its evidence must be the actual argument and a comparison of the applicable conditions, not empirical error bars.",
    comparison: "The toy analytical statement and the comparator's scope must be compared. This fixture does not establish priority or execute a proof check, and no numerical advantage is claimed.",
    selection: "Choose the narrow analytical question with its original domain retained. A missing argument or overlap check stays unresolved rather than being replaced by a compulsory computational prototype.",
    plan: "Retain only the analytical claim and its needed proof/comparison. Unrelated loading design, numerical certification and statistical coverage are not required; no such evidence is claimed to exist.",
  },
] as const;

/** Explicit synthetic prefix, adapted from requestCallPlanning.test.ts; no fake sent calls or usage reset. */
async function constructedBoundary(t: TestContext, first: StageId, overrides: Partial<Record<StageId, string>> = {}) {
  const { root } = await newTask(t, { researchNote: plain("Only constructed fixture material is supplied."), modelId: "synthetic-m132-author" });
  const store = new FileRunStore(root);
  const state = await readState(root);
  const prefix = LIGHTWEIGHT_STAGES.slice(0, stageIndex(first));
  const originalBodies = new Map<string, string>();
  for (const [index, stage] of prefix.entries()) {
    const bodyPath = `${stageDirectory(stage.id)}/body.md`;
    const body = overrides[stage.id] ?? plain(`Constructed upstream material for ${stage.id}; no model request, source-reading operation or scientific execution.`);
    await store.writeText(bodyPath, body);
    originalBodies.set(bodyPath, body);
    const record: DeliveryRecord = {
      schemaVersion: 1, stageId: stage.id, stageNumber: index + 1, callIds: [], stageCallIds: [], rawAnswerPaths: [], bodyPath,
      researchNote: { givenSeparately: false, path: "run/current-research.md" }, issuesAndRevisions: { givenSeparately: false, path: null },
      files: [], fileSha256: { [bodyPath]: sha256(body) }, fileBlocks: [], manuscriptFiles: [], incomplete: false,
      author: null, model: { id: "constructed-upstream-not-a-model-call" }, localNotes: [], pdf: { status: "pending" },
      deliveredAt: state.updatedAt, ...buildStamp(currentBuildIdentity()),
    };
    await store.writeJson(`${stageDirectory(stage.id)}/delivery.json`, record);
  }
  const delivered = prefix.map(stage => stage.id);
  await writeRegistry(store, delivered, first);
  await store.writeState({ ...state, position: { stageId: first, delivered }, machine: { kind: "waiting_user", reason: "between_stages" } });
  assert.equal((await readUsage(store)).calls.sent, 0, "constructed records are not charged or represented as real upstream calls");
  assert.deepEqual(await callIdsOnDisk(root), []);
  return { root, prefix, originalBodies };
}

function assertGuidance(request: ProviderRequest): void {
  const task = LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd();
  assert.ok(request.requestText.includes(task), `${request.stageId}: complete production task reached the provider`);
  // Check only the production task, not a scripted answer or an upstream quotation of guidance.
  for (const pattern of EXPECTED[request.stageId] ?? []) assert.match(task, pattern, `${request.stageId}: ${pattern}`);
  if (request.stageId === "research_target_contract") {
    assert.match(task, /analytic contribution does not require a computational prototype/i);
    assert.match(task, /For required numerical certification or statistical validation/i);
  }
}

async function assertMaterial(root: string, request: ProviderRequest, source: StageId, body: string, level: 2 | 3): Promise<void> {
  const relative = `${stageDirectory(source)}/body.md`;
  const entries = (await readJson<InputInventory>(root, callPaths(request.callId).inputs)).entries.filter(entry => entry.path === relative);
  assert.equal(entries.length, 1, `${request.stageId}: one original material identity for ${source}`);
  assert.deepEqual([entries[0].level, entries[0].delivery, entries[0].bytes, entries[0].sha256],
    [level, "provided", Buffer.byteLength(body), sha256(body)]);
  assert.ok(request.requestText.includes(body), `${request.stageId}: original ${source} bytes are actually supplied`);
}

async function assertForward(root: string, provider: ScriptedProvider, tools: ScriptedTools, first: StageId, last: StageId,
  originalBodies: ReadonlyMap<string, string>): Promise<void> {
  const expected = LIGHTWEIGHT_STAGES.slice(stageIndex(first), stageIndex(last) + 1);
  assert.deepEqual(provider.requests.map(request => request.stageId), expected.map(stage => stage.id));
  assert.equal(provider.count, expected.length, "one ordinary call per tested stage; no implicit supplement or retry");
  assert.equal((await readUsage(new FileRunStore(root))).calls.sent, expected.length);
  assert.deepEqual(await callIdsOnDisk(root), [...provider.callIds].sort(), "no hidden prepared call");
  assert.equal(tools.count, 0);
  assert.equal(await exists(root, "run/executions"), false, "scientific receipts are not invented from a narrative");
  const state = await readState(root);
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(state.position.stageId, LIGHTWEIGHT_STAGES[stageIndex(last) + 1].id);
  assert.deepEqual(state.position.delivered, LIGHTWEIGHT_STAGES.slice(0, stageIndex(last) + 1).map(stage => stage.id));
  assert.doesNotMatch(JSON.stringify(state), noSciencePass);
  assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl"))
    .filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
  assert.deepEqual((await readJsonLines<ActivityEntry>(root, "run/activity.jsonl"))
    .filter(entry => ["tool_round", "tool_operation", "continuation", "wrap_up"].includes(entry.kind)), []);
  for (const [relative, body] of originalBodies) assert.equal(await readText(root, relative), body, `constructed original remains unchanged: ${relative}`);
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
}

test("M132 upstream contribution guidance carries six distinct conditional or narrow plans through actual 04-08 requests (SYNTHETIC)", async t => {
  for (const scenario of cases) await t.test(scenario.name, async subtest => {
    const { root, originalBodies } = await constructedBoundary(subtest, "literature_survey");
    const bodies = new Map<StageId, string>([
      ["literature_survey", plain(scenario.literature)], ["idea_generation", plain(scenario.candidate)],
      ["novelty_context_check", plain(scenario.comparison)], ["idea_confirmation", plain(scenario.selection)],
      ["research_target_contract", plain(scenario.plan)],
    ]);
    const provider = new ScriptedProvider(request => ({ text: bodies.get(request.stageId) ?? assert.fail("unexpected stage"), finishReason: "stop" }));
    const tools = new ScriptedTools();
    const engine = await restart(root, { provider, tools, offeredTools: ["read_file", "python"] });
    assert.equal((await engine.setStopBoundary("research_target_contract")).rejection, undefined);
    for (const stage of ideaSegment) {
      assert.equal((await engine.advance()).rejection, undefined, `${scenario.name}/${stage.id}`);
      const request = provider.requests.at(-1)!;
      assertGuidance(request);
      const delivery = await readDelivery(root, stage.id);
      assert.equal(delivery.incomplete, false, "scientific uncertainty remains an ordinary forward delivery");
      assert.equal(delivery.callIds.length, 1);
      assert.deepEqual(delivery.toolRoundCallIds, []);
      assert.deepEqual(delivery.files, []);
      assert.equal(delivery.researchNote.givenSeparately, false);
      assert.equal(delivery.issuesAndRevisions.givenSeparately, false);
      assert.equal(await readText(root, `${stageDirectory(stage.id)}/body.md`), bodies.get(stage.id));
      assert.equal(await readText(root, callPaths(delivery.callIds[0]).answer), bodies.get(stage.id), "scripted author bytes are not rewritten");
      assert.doesNotMatch(JSON.stringify(delivery), noSciencePass);
      const sources: Partial<Record<StageId, readonly StageId[]>> = {
        idea_generation: ["literature_survey"], novelty_context_check: ["literature_survey", "idea_generation"],
        idea_confirmation: ["novelty_context_check", "idea_generation"], research_target_contract: ["novelty_context_check", "idea_confirmation"],
      };
      for (const source of sources[stage.id] ?? []) await assertMaterial(root, request, source, bodies.get(source)!, 2);
    }
    await assertForward(root, provider, tools, "literature_survey", "research_target_contract", originalBodies);
  });
});

test("M132 stage16 keeps a missing analytical comparison open without a compulsory accuracy campaign or retry (SYNTHETIC)", async t => {
  const contract = plain("Retained toy claim: explain the elementary identity x+x=2x. No numerical acceptance target, loading-design comparison or statistical experiment is required. Its relationship to the closest original argument has not been established; no originality claim is accepted.");
  const review = plain("A supplied synthetic hand account supports only the toy identity, not its novelty. The closest analytical comparison is still unexamined. Hypothetical supporting solver checks or finer grids do not provide that missing argument. No program, execution receipt or statistical result exists in this fixture.");
  const { root, originalBodies } = await constructedBoundary(t, "calculation_need_check", {
    research_target_contract: contract, derivation_review: review,
  });
  const body = plain("The retained toy identity needs no numerical calculation. Its originality remains unresolved because the closest analytical argument has not been compared; this is not an observed accuracy failure or an adverse scientific result. No new design experiment, statistical certification, tool operation or automatic retry is requested. Deliver a conditional analytical report with that question open.");
  const provider = new ScriptedProvider(() => ({ text: body, finishReason: "stop" }));
  const tools = new ScriptedTools();
  const engine = await restart(root, { provider, tools, offeredTools: ["read_file", "python"] });
  assert.equal((await engine.setStopBoundary("calculation_need_check")).rejection, undefined);
  assert.equal((await engine.advance()).rejection, undefined);
  const request = provider.requests[0];
  assertGuidance(request);
  await assertMaterial(root, request, "derivation_review", review, 2);
  await assertMaterial(root, request, "research_target_contract", contract, 3);
  const delivery = await readDelivery(root, "calculation_need_check");
  assert.equal(delivery.incomplete, false);
  assert.equal(delivery.callIds.length, 1);
  assert.deepEqual(delivery.toolRoundCallIds, []);
  assert.deepEqual(delivery.files, []);
  assert.equal(delivery.researchNote.givenSeparately, false);
  assert.equal(delivery.issuesAndRevisions.givenSeparately, false);
  assert.equal(await readText(root, `${stageDirectory("calculation_need_check")}/body.md`), body);
  assert.equal(await readText(root, callPaths(delivery.callIds[0]).answer), body);
  assert.doesNotMatch(JSON.stringify(delivery), noSciencePass);
  await assertForward(root, provider, tools, "calculation_need_check", "calculation_need_check", originalBodies);
});
