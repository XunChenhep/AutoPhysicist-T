// SYNTHETIC / NOT RESEARCH. Offline engineering regression, with no LLM or tool calls.
// The real engine sends the stage prompts and saves ordinary forward deliveries, including
// unresolved novelty, numerical and reproduction work. None of these findings is a gate.
// One forward run and private snapshots before stages 17 and 22 avoid three full runs.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import type { ActivityEntry, RunEvent } from "../../src/lightweight/events.js";
import { generateRecordsSummary } from "../../src/lightweight/recordsSummary.js";
import type { RegistryFile } from "../../src/lightweight/researchRecords.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import type { ProviderAnswer, ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, copyTask, newTask, readDelivery, readJson, readJsonLines, readState, readText, restart } from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC SCIENTIFIC CLOSURE GUIDANCE FIXTURE - NOT RESEARCH";
const NOVELTY = "Synthetic adverse finding: the strongest comparator's definitions, assumptions and equations have not been compared; a different label does not establish an increment.";
const NUMERICAL = "Synthetic adverse finding: only solver convergence is available; combined numerical error and an independent control are missing, so the central distinction remains unresolved.";
const METHOD = "Synthetic method gap: a mathematical argument and supporting solver checks exist, but no runnable core-method implementation or verified error-control dependency is available. The proposed diagnostic remains unexecuted and cannot support the claim.";
const REPRODUCTION = "Synthetic reader finding: central formulas, coefficients, diagnostic definitions, parameters and reproduction files are missing; the central method cannot be reconstructed.";
const WITHDRAWAL = "The synthetic original-result claim is withdrawn; the deliverable is a limited research report, with no supported novelty or numerical distinction.";
const allGaps = `${FIXTURE}\n${NOVELTY}\n${NUMERICAL}\n${METHOD}\n${REPRODUCTION}\n${WITHDRAWAL}\n`;
const draft = `${FIXTURE}\nThe synthetic draft records the unresolved comparison and computation.\n${allGaps}`;
const revised = `${FIXTURE}\nThe revised synthetic report retains the withdrawal and the missing reproduction material.\n${allGaps}`;
const draftPath = `${stageDirectory("manuscript_draft")}/body.md`;
const revisedPath = `${stageDirectory("manuscript_review")}/files/report.md`;

const plain = (text: string): ProviderAnswer => ({ text: `${FIXTURE}\n${text}\n`, finishReason: "stop" });

function mainAnswer(request: ProviderRequest): ProviderAnswer {
  switch (request.stageId) {
    case "novelty_context_check":
      return { text: structuredAnswer({ body: `${FIXTURE}\n${NOVELTY}\n`, note: `${FIXTURE}\n${NOVELTY}\n`, issues: [`${NOVELTY}\n`] }), finishReason: "stop" };
    case "research_target_contract":
      return plain(`${METHOD} The decisive comparison remains planned; the comparator has not been checked. No extra precision or scan is proposed.`);
    case "programming_plan":
      return plain(`${METHOD} Only a solver-convergence check is planned. There is no combined error estimate or independent control yet.`);
    case "program_data_preparation":
      return plain("No program, input, parameter file, dependency list or reproduction recipe was prepared; no calculation was run.");
    case "program_execution":
      return plain("The synthetic narrative reports solver convergence alone. There are no actual numerical outputs or execution records in this fixture.");
    case "computation_review":
      return { text: structuredAnswer({ body: `${FIXTURE}\n${NUMERICAL}\n`, note: `${FIXTURE}\n${NOVELTY}\n${NUMERICAL}\n`, issues: [`${NUMERICAL}\n${WITHDRAWAL}\n`] }), finishReason: "stop" };
    case "evidence_synthesis":
      return { text: structuredAnswer({ body: allGaps, note: allGaps, issues: [`${REPRODUCTION}\n${WITHDRAWAL}\n`] }), finishReason: "stop" };
    case "manuscript_draft": return { text: draft, finishReason: "stop" };
    case "manuscript_review":
      return { text: structuredAnswer({ body: `${FIXTURE}\n${REPRODUCTION}\n`, note: allGaps, issues: [`${REPRODUCTION}\n${WITHDRAWAL}\n`],
        files: [{ name: "report.md", content: revised, manuscript: true }] }), finishReason: "stop" };
    default: return plain(`Ordinary prose for ${request.stageId}; no additional work was performed and the unresolved findings remain in effect.`);
  }
}

/** Check guidance in the stage-task part of a request that was actually sent, not upstream answers or common blocks. */
function assertGuidance(request: ProviderRequest): void {
  const expected = LIGHTWEIGHT_FLOW.stageTexts[request.stageId].trimEnd();
  const start = request.requestText.indexOf(expected);
  assert.ok(start >= 0, `${request.stageId}: the actual request carries its stage task`);
  const text = request.requestText.slice(start, start + expected.length);
  const patterns: Partial<Record<StageId, RegExp[]>> = {
    novelty_context_check: [/strongest direct comparators/i, /definitions, methods and results/i,
      /equations or algorithms.*conventions, assumptions and domains/i, /name or notation.*does not (?:by itself )?establish an increment/i],
    research_target_contract: [/strongest existing result or method/i, /before costly calculations/i,
      /comparison outcome.*distinguish.*increment/i, /resources.*prioritize.*decisive check.*precision or wider scans/i,
      /mathematical justification.*constructive route from actual inputs.*scientific output/i,
      /unverified implementation, dependency or error-control assumptions/i,
      /analytic contribution does not require a computational prototype/i],
    programming_plan: [/numerical errors.*propagate.*central result/i, /combined effect.*resolve.*claimed difference/i,
      /convergence of one step.*not a total error estimate/i, /systematic effects.*separately/i,
      /control.*failure modes differ/i, /shared code.*identity by construction.*not an independent check/i,
      /smallest claim-deciding test.*independent critical control before broad scans or expensive refinement/i,
      /precision from the claim's error target.*higher precision selectively.*reuse preserves accuracy/i,
      /criteria now.*numerical error floor.*without relaxing the required accuracy.*before any result is seen/i,
      /input generation or supporting solver checks alone do not establish.*feasibility/i,
      /available dependencies and tested operations.*assumed numerical guarantees and unimplemented steps/i,
      /when necessary and offered.*representative prototype/i,
      /small slice does not satisfy unexecuted coverage or establish conclusions beyond what it actually tests/i,
      /bounded diagnostic.*core method.*without relaxing the original criteria or treating execution alone as validation of the dependent claim/i,
      /rather than repeatedly refining a prerequisite without progress/i],
    program_data_preparation: [/program.*final form.*file/i, /reproduction recipe.*dependencies.*parameter.*entry points and arguments.*execution order.*outputs and diagnostics/i,
      /planned, implemented, executed and validated in your own words/i, /unavailable dependencies.*untested steps/i, /recipe is not evidence that it ran/i,
      /Where practical.*progress per case/i, /full raw outputs in their files.*summary linking to them.*diagnostic definitions.*error estimates or their absence.*failures and unrun work/i,
      /representative difficult-case pilot.*when useful.*easy smoke case does not establish the cost of harder cases/i],
    computation_review: [/principal reported numbers have identifiable saved output sources/i,
      /obvious contradiction in values, units, conventions or execution status/i,
      /This stage does not perform the strict independent scientific review/i,
      /the lighter check does not waive the original scientific standards or turn those obligations into passes/i,
      /State which original files or ranges you actually inspected/i,
      /original test's quantity, normalization, units and threshold.*whether that test was evaluated.*diagnostic separate/i],
    evidence_synthesis: [/decisive comparison.*still missing/i, /Adverse findings.*Computation Review.*stay in force/i,
      /calculation or check not yet done stays open/i,
      /retain the original criterion and its actual outcome.*quantity, normalization, units and threshold.*left unrun or its outcome is unknown.*diagnostic/i],
    manuscript_draft: [/central analysis self-contained/i, /formulas, assumptions, definitions, coefficients or parameter values and conditions/i,
      /stage labels or a formula number alone.*do not replace/i,
      /reproduction material.*inputs, programs, dependencies, run instructions and diagnostic definitions.*outputs/i,
      /unexecuted plans.*missing/i, /files already delivered/i,
      /predeclared acceptance test.*original quantity, normalization, units, threshold and actual outcome.*derived diagnostic separately/i],
    manuscript_review: [/reader can reconstruct.*full formulas, definitions, parameters and conditions.*without internal stage notes/i,
      /reproduce.*outputs.*existing inputs, programs and run recipe.*missing or unexecuted parts explicit/i,
      /reported acceptance test preserves the original quantity, normalization, units, threshold and recorded outcome.*derived diagnostic distinct/i],
    journal_fit_review: [/executed environment.*recorded validation.*files attached to the manuscript/i,
      /missing or unread task-level lockfile.*packaging or access gap.*not proof.*runtime was unlocked/i,
      /baseline version lock alone does not certify every program dependency or numerical result/i],
  };
  for (const pattern of patterns[request.stageId] ?? []) assert.match(text, pattern, `${request.stageId}: ${pattern}`);
}

async function assertProvided(root: string, request: ProviderRequest, relative: string, content: string, role?: string): Promise<void> {
  const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
  const entry = inventory.entries.find(item => item.path === relative && (role === undefined || item.role === role));
  assert.ok(entry, `${request.stageId}: ${relative} is inventoried`);
  assert.equal(entry.delivery, "provided", `${request.stageId}: ${relative} is provided in full`);
  assert.ok(request.requestText.includes(content), `${request.stageId}: the authoritative content of ${relative} reaches the request`);
  if (role === "manuscript_file") assert.equal(entry.level, 2, `${request.stageId}: current manuscript is level two`);
}

async function assertOrdinaryCompletion(root: string, provider: ScriptedProvider, tools: ScriptedTools, first: StageId): Promise<void> {
  const stages = LIGHTWEIGHT_STAGES.slice(stageIndex(first));
  const state = await readState(root);
  assert.deepEqual(state.machine, { kind: "flow_complete" });
  assert.deepEqual(state.position.delivered, LIGHTWEIGHT_STAGES.map(stage => stage.id));
  assert.deepEqual(provider.requests.map(request => request.stageId), stages.map(stage => stage.id), "one ordinary forward call per remaining stage, with no supplement or re-ask");
  assert.equal(tools.count, 0, "no scientific finding implicitly requests a tool");
  assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
  assert.deepEqual((await readJsonLines<ActivityEntry>(root, "run/activity.jsonl")).filter(entry => ["tool_round", "tool_operation", "continuation", "wrap_up"].includes(entry.kind)), []);
  const registry = await readJson<RegistryFile>(root, "run/registry.json");
  const noSciencePass = /"(?:scientific|novelty|evidence|reproducibility|independentControl)[^"]*(?:pass|accept)[^"]*"\s*:/i;
  assert.doesNotMatch(JSON.stringify(state), noSciencePass, "flow_complete is not a scientific acceptance flag");
  assert.doesNotMatch(JSON.stringify(registry), noSciencePass, "the registry records delivery facts without scientific acceptance");
  for (const stage of stages) {
    const delivery = await readDelivery(root, stage.id);
    assert.equal(delivery.incomplete, false, `${stage.id}: scientific gaps do not make a received answer technically incomplete`);
    assert.equal(delivery.callIds.length, 1, `${stage.id}: its first answer is delivered`);
    assert.doesNotMatch(JSON.stringify(delivery), noSciencePass, `${stage.id}: no local science-pass field is assigned`);
    const request = provider.requests.find(item => item.stageId === stage.id)!;
    assertGuidance(request);
    assert.equal(await readText(root, callPaths(request.callId).answer), provider.script ? (await provider.script(request, stages.indexOf(stage) + 1)).text : assert.fail("scripted fixture"));
  }
  await assertInvariants(root);
  await assertRequestRecords(root, provider.requests);
}

test("scientific closure guidance: missing comparisons, numerical controls and reproduction material remain ordinary offline forward deliveries (SYNTHETIC / NOT RESEARCH)", async t => {
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\nNo research has been performed.\n` });
  let beforeProgramming = "", beforeManuscript = "";

  await t.test("stage requests carry neutral scientific guidance while adverse revisions and the newest manuscript reach the Final Report", async () => {
    const provider = new ScriptedProvider(mainAnswer);
    const tools = new ScriptedTools();
    const engine = await restart(root, { provider, tools, recordsSummary: generateRecordsSummary });
    for (const stage of LIGHTWEIGHT_STAGES) {
      const result = await engine.advance();
      assert.equal(result.rejection, undefined, `${stage.id}: received reply is accepted without a science gate`);
      assert.equal(result.view.position?.delivered.at(-1), stage.id);
      if (stage.id === "calculation_need_check") beforeProgramming = await copyTask(t, { root });
      if (stage.id === "evidence_synthesis") beforeManuscript = await copyTask(t, { root });
    }
    await assertOrdinaryCompletion(root, provider, tools, "reference_intake");
    const sent = (stageId: StageId) => provider.requests.find(request => request.stageId === stageId)!;
    for (const stageId of ["research_target_contract", "programming_plan", "computation_review", "evidence_synthesis", "manuscript_draft", "manuscript_review", "final_report"] as const) {
      assert.ok(sent(stageId).requestText.includes(NOVELTY), `${stageId}: unresolved novelty survives later requests`);
      await assertProvided(root, sent(stageId), "run/revision-record.md", NOVELTY);
    }
    await assertProvided(root, sent("evidence_synthesis"), `${stageDirectory("computation_review")}/body.md`, NUMERICAL);
    for (const stageId of ["research_target_contract", "programming_plan"] as const) {
      assert.ok((await readText(root, `${stageDirectory(stageId)}/body.md`)).includes(METHOD), `${stageId}: missing core method is accepted without an implicit prototype call`);
    }
    for (const stageId of ["manuscript_draft", "manuscript_review", "final_report"] as const) {
      await assertProvided(root, sent(stageId), `${stageDirectory("evidence_synthesis")}/body.md`, allGaps);
      assert.ok(sent(stageId).requestText.includes(WITHDRAWAL), `${stageId}: no later promotion erases the adverse revision`);
    }
    await assertProvided(root, sent("manuscript_review"), draftPath, draft, "manuscript_file");
    for (const stageId of ["journal_fit_review", "final_report"] as const) await assertProvided(root, sent(stageId), revisedPath, revised, "manuscript_file");
    assert.deepEqual((await readJson<RegistryFile>(root, "run/registry.json")).currentManuscript, { stageId: "manuscript_review", files: [revisedPath] });
    assert.deepEqual((await readDelivery(root, "program_data_preparation")).files, [], "missing reproduction material is not silently fabricated");
  });

  await t.test("plain solver-convergence and assigned-flag replies do not cause a rejection, pause, extra call or implicit independent check", async () => {
    assert.ok(beforeProgramming, "private stage-17 snapshot was made by the preceding engine run");
    const provider = new ScriptedProvider(request => plain(request.stageId === "computation_review"
      ? `${NUMERICAL} A synthetic success flag was assigned and an identity was satisfied by construction; neither is a separate control.`
      : request.stageId === "evidence_synthesis" ? `${NUMERICAL}\n${WITHDRAWAL}`
      : `${NUMERICAL} No additional verification was executed in ${request.stageId}.`));
    const tools = new ScriptedTools();
    const engine = await restart(beforeProgramming, { provider, tools, recordsSummary: generateRecordsSummary });
    for (const stage of LIGHTWEIGHT_STAGES.slice(stageIndex("programming_plan"))) assert.equal((await engine.advance()).rejection, undefined, stage.id);
    await assertOrdinaryCompletion(beforeProgramming, provider, tools, "programming_plan");
    const synthesis = provider.requests.find(request => request.stageId === "evidence_synthesis")!;
    await assertProvided(beforeProgramming, synthesis, `${stageDirectory("computation_review")}/body.md`, NUMERICAL);
    for (const stageId of ["manuscript_draft", "manuscript_review", "final_report"] as const) {
      const request = provider.requests.find(item => item.stageId === stageId)!;
      await assertProvided(beforeProgramming, request, `${stageDirectory("evidence_synthesis")}/body.md`, `${NUMERICAL}\n${WITHDRAWAL}`);
    }
    assert.equal((await readDelivery(beforeProgramming, "computation_review")).issuesAndRevisions.givenSeparately, false, "plain adverse replies need no issue labels");
  });

  await t.test("plain manuscript missing formulas, parameters and files is delivered as current manuscript and remains visible to both reviews and the Final Report", async () => {
    assert.ok(beforeManuscript, "private stage-22 snapshot was made by the preceding engine run");
    const provider = new ScriptedProvider(request => plain(request.stageId === "manuscript_draft" ? REPRODUCTION
      : `${REPRODUCTION} No revision or reproduction work was feasible; the current manuscript is unchanged.`));
    const tools = new ScriptedTools();
    const engine = await restart(beforeManuscript, { provider, tools, recordsSummary: generateRecordsSummary });
    for (const stage of LIGHTWEIGHT_STAGES.slice(stageIndex("manuscript_draft"))) assert.equal((await engine.advance()).rejection, undefined, stage.id);
    await assertOrdinaryCompletion(beforeManuscript, provider, tools, "manuscript_draft");
    const body = plain(REPRODUCTION).text;
    for (const stageId of ["manuscript_review", "journal_fit_review", "final_report"] as const) {
      const request = provider.requests.find(item => item.stageId === stageId)!;
      await assertProvided(beforeManuscript, request, draftPath, body, "manuscript_file");
      await assertProvided(beforeManuscript, request, "run/revision-record.md", REPRODUCTION);
    }
    assert.deepEqual((await readJson<RegistryFile>(beforeManuscript, "run/registry.json")).currentManuscript, { stageId: "manuscript_draft", files: [draftPath] });
    for (const stageId of ["manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"] as const) {
      const delivery = await readDelivery(beforeManuscript, stageId);
      assert.deepEqual(delivery.files, [], `${stageId}: no implicit reproduction file or replacement manuscript`);
      assert.equal(delivery.researchNote.givenSeparately, false, `${stageId}: no mandatory scientific answer structure`);
    }
  });
});
