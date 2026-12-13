// SYNTHETIC / NOT RESEARCH. These deterministic offline replies do not test whether
// an author can discover novelty. They test the policy in actual engine requests,
// bounded tool feedback, verbatim delivery, history preservation and manual stops.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths } from "../../src/lightweight/calls.js";
import { writeRegistry, type DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import { sha256 } from "../../src/lightweight/materials.js";
import type { RegistryFile } from "../../src/lightweight/researchRecords.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ProviderAnswer, ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, beforeRemoval, newTask, readBytes,
  readDelivery, readJson, readJsonLines, readMeta, readState, readText } from "./helpers/taskFixture.js";
import { promises as fs } from "node:fs";
import path from "node:path";

const FIXTURE = "SYNTHETIC CONTRIBUTION-FIRST PLANNING - NOT SCIENTIFIC EVIDENCE";
const IDEA_STAGES = ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"] as const;
type IdeaStage = typeof IDEA_STAGES[number];
const NO_TOOLS = "No tools are offered in this request.";
const NO_SCIENCE_PASS = /"(?:scientific|novelty|evidence|reproducibility|independentControl)[^"]*(?:pass|accept)[^"]*"\s*:/i;

async function planningFixture(t: TestContext, label: string, goal?: string, roundCap = 2, start: StageId = IDEA_STAGES[0]) {
  const note = `${FIXTURE}\n${label}: ${goal ?? "Synthetic source-only input; no user goal supplied."}\nNo actual scientific reading, proof, execution or novelty assessment has occurred.\n`;
  const { root } = await newTask(t, { researchNote: note, userGoal: goal === undefined ? undefined : { focusOrExclusions: goal },
    modelId: "synthetic-contribution-planning-provider", roundCap });
  const store = new FileRunStore(root), initial = await readState(root);
  const prefix = LIGHTWEIGHT_STAGES.slice(0, stageIndex(start));
  const preserved = new Map<string, Buffer>();
  // A constructed prefix is not model calls or inherited research.
  for (const [index, stage] of prefix.entries()) {
    const bodyPath = `${stageDirectory(stage.id)}/body.md`;
    const body = `${note}Constructed source-stage ${stage.id}; no research accepted.\n`;
    await store.writeText(bodyPath, body);
    const delivery: DeliveryRecord = {
      schemaVersion: 1, stageId: stage.id, stageNumber: index + 1,
      callIds: [], stageCallIds: [], rawAnswerPaths: [], bodyPath,
      researchNote: { givenSeparately: false, path: "run/current-research.md" },
      issuesAndRevisions: { givenSeparately: false, path: null }, files: [],
      fileSha256: { [bodyPath]: sha256(body) }, fileBlocks: [], manuscriptFiles: [],
      incomplete: false, author: null, model: { id: "constructed-prefix-not-a-model-call" },
      localNotes: [], pdf: { status: "pending" }, deliveredAt: initial.updatedAt,
      ...buildStamp(currentBuildIdentity()),
    };
    const deliveryPath = `${stageDirectory(stage.id)}/delivery.json`;
    await store.writeJson(deliveryPath, delivery);
    for (const relative of [bodyPath, deliveryPath]) preserved.set(relative, await store.readBytes(relative));
  }
  const delivered = prefix.map(stage => stage.id);
  await writeRegistry(store, delivered, start);
  await store.writeState({ ...initial, position: { stageId: start, delivered },
    machine: { kind: "waiting_user", reason: "between_stages" } });
  return { root, store, preserved, note };
}

function assertActualGuidance(request: ProviderRequest): void {
  assert.ok(IDEA_STAGES.includes(request.stageId as IdeaStage), "only the four planning stages are requested");
  const stageId = request.stageId as IdeaStage;
  for (const block of [LIGHTWEIGHT_FLOW.stageTexts[stageId], LIGHTWEIGHT_FLOW.commonTexts.increment,
    LIGHTWEIGHT_FLOW.commonTexts.revisions, LIGHTWEIGHT_FLOW.commonTexts.honesty])
    assert.ok(request.requestText.includes(block.trimEnd()), `${stageId}: actual request contains the complete current policy block`);
  const increment = LIGHTWEIGHT_FLOW.commonTexts.increment;
  for (const phrase of ["not permission to choose a verification paper by default", "new physical quantity or prediction",
    "Verification and reproduction serve as baselines and controls", "existing rounds", "no independent contribution has been identified",
    "not a verification-paper selection or an innovation pass", "A theoretical result need not require a numerical program",
    "an unresolved claim to originality or an unconfirmed publication level does not block ordinary stage delivery or flow completion"])
    assert.ok(increment.includes(phrase), `${stageId}: contribution preference is present without a scientific admission gate: ${phrase}`);
  for (const phrase of ["Rank candidates first by the useful new answer", "not to promote an easy consistency check",
    "give a promising but unprepared direction a bounded check", "rather than only promising to replan in the report"])
    assert.ok(request.requestText.includes(phrase), `${stageId}: actual request supplies value-first selection and bounded practical replanning: ${phrase}`);
  const revisions = LIGHTWEIGHT_FLOW.commonTexts.revisions;
  for (const phrase of ["does not make operator input a prerequisite", "An explicit user request for reproduction or verification retains its own aim",
    "not permission to replay earlier stages, create another task or extend limits", "keep the original aim and adverse findings visible"])
    assert.ok(revisions.includes(phrase), `${stageId}: ${phrase}`);
  const specific: Record<IdeaStage, string[]> = {
    idea_generation: ["first seek a new physical quantity or prediction", "baselines or controls", "unresolved planning outcome"],
    novelty_context_check: ["A correctness check alone does not supply that addition", "rather than automatically selecting a verification paper",
      "narrow an overlap finding to what the prior work actually settles", "ask what observable consequence remains undecided",
      "Drop any part already implied", "An unfinished calculation alone does not defeat a candidate",
      "Missing evidence establishes neither novelty nor equivalence"],
    idea_confirmation: ["smallest evidence that distinguishes it", "Do not manufacture certainty, request operator branch selection",
      "give first consideration to a new physical quantity", "a bounded first step is credible",
      "Keep the original standard of evidence for the final claim"],
    research_target_contract: ["main route and useful fallbacks should pursue an independent scientific addition", "implementation alone is not an innovation",
      "This truthful delivery is not a scientific success or a new gate on stage progression"],
  };
  for (const phrase of specific[stageId]) assert.ok(LIGHTWEIGHT_FLOW.stageTexts[stageId].includes(phrase), `${stageId}: ${phrase}`);
}

// Optional evidence export uses the existing suite convention, not a new framework.
function keepRequests(root: string, label: string, provider: ScriptedProvider): void {
  const destination = process.env.LW_PROMPT_EVIDENCE;
  if (!destination) return;
  beforeRemoval(root, async () => {
    await fs.mkdir(destination, { recursive: true });
    for (const request of provider.requests) {
      const stem = path.join(destination, `contribution-first-${label}-${request.callId}`);
      await fs.writeFile(`${stem}.md`, request.requestText, { flag: "wx" });
      for (const [extension, relative] of [["inputs.json", callPaths(request.callId).inputs], ["meta.json", callPaths(request.callId).meta]] as const)
        await fs.writeFile(`${stem}.${extension}`, await readBytes(root, relative), { flag: "wx" });
    }
  });
}

const cases = [
  {
    label: "new-relation-normal-tools", mode: "normal", goal: "SYNTHETIC paper-only directed-graph input; seek an independent relation, not a source audit.",
    finding: "Synthetic proposed graph relation has a named strongest comparator and a smallest distinguishing witness still to be checked. Repeating its baseline is not the proposed addition; no novelty was actually established.",
  },
  {
    label: "analytic-conclusion-tools-off", mode: "tools-off", goal: "SYNTHETIC recurrence input; examine a proposed analytical implication without requiring a numerical program.",
    finding: "Synthetic analytical conclusion remains provisional: its short proof and closest-result comparison are planned, not performed. The retained claim requires no numerical program; no computation or novelty was certified.",
  },
  {
    label: "equivalent-prior-result-bounded-wrap-up", mode: "wrap-up", goal: "SYNTHETIC order-theory input; the fixture assumes each considered increment reduces to the prior result.",
    finding: "Synthetic equivalence scenario: bounded materially different alternatives still leave no identified independent contribution. This is an unresolved planning report, not selection of a verification paper and not a scientific negative-result or innovation pass.",
  },
  {
    label: "missing-private-material", mode: "missing", goal: "SYNTHETIC signal-model paper-only input; private code and observations are not available. Choose within the existing bounds without operator material provision.",
    finding: "Synthetic private-material gap remains recorded. An independent implementation could supply a baseline only; the proposed additional relation still lacks deciding evidence. No operator upload or branch choice is required, no reproduction or innovation is claimed, and the missing material is not silently substituted.",
  },
  {
    label: "explicit-user-reproduction", mode: "normal", goal: "SYNTHETIC explicit user instruction: reproduce the stated recurrence result only; do not change this aim to a novel result.",
    finding: "Synthetic reproduction-only user aim is retained. The baseline derivation is unperformed and no independent contribution is claimed; the contribution preference does not override this explicit instruction.",
  },
] as const;

for (const scenario of cases) test(`contribution-first ${scenario.label}: actual 05-08 requests preserve bounded honest delivery, original records and the stop before 09 (SYNTHETIC)`, async t => {
  const fixture = await planningFixture(t, scenario.label, scenario.goal, scenario.mode === "wrap-up" ? 1 : 2);
  const { root, store, preserved, note } = fixture;
  const byStage = new Map<StageId, number>();
  const answers = new Map<string, string>();
  const bodyFor = (stageId: StageId) => `${FIXTURE}\n${scenario.label} / ${stageId}\n${scenario.finding}\n`;
  const tools = new ScriptedTools(operation => {
    assert.equal(operation.tool, "read_file", "the fixture permits no computation or retrieval");
    return { outcome: "not_obtained", summary: "SYNTHETIC requested comparator/private file is unavailable; no scientific finding follows.",
      output: `${FIXTURE}\nNo file or scientific evidence was obtained.\n` };
  });
  const provider = new ScriptedProvider(request => {
    assertActualGuidance(request);
    assert.ok(request.requestText.includes(scenario.goal), "the actual user scope is provided without operator branch selection");
    const ordinal = (byStage.get(request.stageId) ?? 0) + 1;
    byStage.set(request.stageId, ordinal);
    const wantsRead = scenario.mode === "wrap-up" || scenario.mode === "missing" && request.stageId === IDEA_STAGES[0];
    let answer: ProviderAnswer;
    if (wantsRead && ordinal === 1) {
      assert.ok(!request.requestText.includes(NO_TOOLS), "the existing bounded reader is actually offered");
      answer = { text: toolBlock([{ tool: "read_file", path: "working/synthetic-comparator.txt" }],
        `${FIXTURE}\nOne bounded request for an unprovided comparator; this is not a proof or source reading.\n`), finishReason: "stop" };
    } else {
      assert.equal(ordinal, wantsRead ? 2 : 1, "no hidden upstream replay, repeated search or scientific re-ask");
      if (wantsRead) {
        assert.match(request.requestText, /Entry 1 \(read_file\): not_obtained\./);
        assert.ok(request.requestText.includes("No file or scientific evidence was obtained."), "actual failed-tool evidence reaches the next request");
      }
      if (scenario.mode === "wrap-up" || scenario.mode === "tools-off") assert.ok(request.requestText.includes(NO_TOOLS));
      else assert.ok(!request.requestText.includes(NO_TOOLS), "normal/missing-evidence continuation keeps its configured tools");
      if (request.stageId !== IDEA_STAGES[0]) assert.ok(request.requestText.includes(scenario.finding), "the previous unresolved or provisional finding is carried forward");
      answer = { text: structuredAnswer({ body: bodyFor(request.stageId), note: `${note}${scenario.finding}\n`,
        issues: [`${FIXTURE}\n${scenario.finding}\n`] }), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    }
    answers.set(request.callId, answer.text);
    return answer;
  });
  keepRequests(root, scenario.label, provider);
  const engine = await LightweightEngine.open(root, { provider, tools, offeredTools: scenario.mode === "tools-off" ? [] : ["read_file"] });
  assert.equal((await engine.setStopBoundary("research_target_contract")).rejection, undefined);
  for (const [index, stageId] of IDEA_STAGES.entries()) {
    const result = await engine.advance();
    assert.equal(result.rejection, undefined, `${stageId}: provisional, adverse and unresolved replies are not rejected`);
    assert.deepEqual(result.view.position?.delivered, LIGHTWEIGHT_STAGES.slice(0, 5 + index).map(stage => stage.id));
    const state = await readState(root);
    assert.equal(state.openCall, null);
    assert.equal(state.position.stageId, LIGHTWEIGHT_STAGES[5 + index].id);
    assert.deepEqual(state.machine, { kind: "waiting_user", reason: index === 3 ? "stop_boundary" : "between_stages" });
    assert.equal((await readJson<{ auto: boolean }>(root, "control.json")).auto, false, "one advance never enables Auto");
    const delivery = await readDelivery(root, stageId);
    assert.equal(await readText(root, delivery.bodyPath), bodyFor(stageId));
    assert.equal(delivery.fileSha256?.[delivery.bodyPath], sha256(bodyFor(stageId)));
    assert.equal(delivery.incomplete, false, "missing scientific evidence does not become a technical incomplete-delivery flag");
    assert.deepEqual(delivery.files, [], "no fabricated proof, program or reproduction package");
    assert.doesNotMatch(JSON.stringify(delivery), NO_SCIENCE_PASS);
    for (const [relative, bytes] of preserved) assert.deepEqual(await store.readBytes(relative), bytes, `${relative}: upstream history is unchanged`);
    for (const relative of [delivery.bodyPath, `${stageDirectory(stageId)}/delivery.json`]) preserved.set(relative, await store.readBytes(relative));
  }
  const expectedPerStage = scenario.mode === "wrap-up" ? [2, 2, 2, 2] : scenario.mode === "missing" ? [2, 1, 1, 1] : [1, 1, 1, 1];
  assert.deepEqual(IDEA_STAGES.map(stage => byStage.get(stage)), expectedPerStage);
  assert.equal(provider.count, expectedPerStage.reduce((sum, count) => sum + count, 0));
  assert.equal(tools.count, scenario.mode === "wrap-up" ? 4 : scenario.mode === "missing" ? 1 : 0);
  assert.ok(provider.requests.every(request => request.stageId !== "data_need_check"), "nothing enters stage 09");
  for (const request of provider.requests) {
    assert.equal(await readText(root, callPaths(request.callId).answer), answers.get(request.callId), "every original reply, including tool-only replies, is retained verbatim");
    if (scenario.mode === "wrap-up" && byStage.get(request.stageId) === 2) {
      const last = provider.requests.filter(item => item.stageId === request.stageId).at(-1)!;
      if (request === last) assert.equal((await readMeta(root, request.callId)).wrapUp, "rounds_exhausted");
    }
  }
  if (scenario.mode === "wrap-up") {
    const rounds = await readJson<RoundsFile>(root, "run/rounds.json");
    for (const stageId of IDEA_STAGES) assert.equal(rounds.byStage[stageId]?.answers.filter(answer => !answer.refunded).length, 1, "one persistent bounded tool round per stage, no limit extension");
  } else if (scenario.mode === "tools-off") {
    // The engine initializes this mechanical ledger even without a tool request.
    const rounds = await readJson<RoundsFile>(root, "run/rounds.json");
    for (const stageId of IDEA_STAGES) assert.equal(rounds.byStage[stageId]?.answers.filter(answer => !answer.refunded).length ?? 0, 0,
      "analytical planning does not force a program or a counted tool round");
  }
  assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
  assert.doesNotMatch(JSON.stringify(await readState(root)), NO_SCIENCE_PASS);
  assert.doesNotMatch(JSON.stringify(await readJson<RegistryFile>(root, "run/registry.json")), NO_SCIENCE_PASS);
  await assertRequestRecords(root, provider.requests);
  await assertInvariants(root);
});

// Same known method, different coverage. The scripted verdict tests transport, never scientific judgment.
for (const covered of [false, true]) test(`observable ${covered ? "settled" : "open"} after the last comparison round: preserve scope through 08 (SYNTHETIC)`, async t => {
  const prior = ["The same wave equation is available.", "Boundary inputs are fixed.", "The limiting speed is known.",
    "A sensitivity bound is available.", covered ? "The reference also gives the reflected pulse delay." : "Only the incident pulse was analyzed."];
  const label = covered ? "covered-delay" : "open-delay";
  const { root, store } = await planningFixture(t, label, undefined, prior.length);
  const question = "What delay would the reflected pulse exhibit at fixed boundary inputs?";
  const decision = covered ? "Known delay. No independent prediction identified."
    : "Unresolved delay. Check the short-path limit first. Reject if the reference already implies the delay.";
  const comparison = `${prior[0]} ${prior.at(-1)} ${decision}`;
  const file = "working/comparator.txt";
  await store.writeText(file, prior.join("\n") + "\n");
  const tools = new ScriptedTools(async (operation, n) => {
    assert.equal(operation.params.path, file);
    assert.deepEqual([operation.params.startLine, operation.params.endLine], [n, n]);
    return { outcome: "completed", summary: FIXTURE, output: (await store.readText(file)).split("\n")[n - 1] + "\n" };
  });
  const provider = new ScriptedProvider(request => {
    assertActualGuidance(request);
    const { stageId, requestText } = request;
    if (stageId === "novelty_context_check") {
      assert.ok(requestText.includes(question));
      const line = tools.count + 1;
      if (line <= prior.length) return { text: toolBlock([{ tool: "read_file", path: file, startLine: line, endLine: line }]), finishReason: "stop" };
      assert.ok(requestText.includes(NO_TOOLS));
      for (const fact of prior) assert.ok(requestText.includes(fact), "the last round must retain the actual scope of prior work");
    }
    if (stageId === "idea_confirmation" || stageId === "research_target_contract")
      assert.ok(requestText.includes(comparison), "the covered part and remaining question reach the decision and contract together");
    const body = `${FIXTURE}\n${stageId === "idea_generation" ? question : comparison}\n`;
    return { text: structuredAnswer({ body, note: body }), finishReason: "stop" };
  });
  keepRequests(root, label, provider);
  const engine = await LightweightEngine.open(root, { provider, tools, offeredTools: ["read_file"] });
  assert.equal((await engine.setStopBoundary("research_target_contract")).rejection, undefined);
  for (const stage of IDEA_STAGES) assert.equal((await engine.advance()).view.position?.delivered.at(-1), stage);
  assert.equal(provider.count, IDEA_STAGES.length + prior.length);
  assert.equal(tools.count, prior.length);
  const last = provider.requests.filter(r => r.stageId === "novelty_context_check").at(-1)!;
  assert.equal((await readMeta(root, last.callId)).wrapUp, "rounds_exhausted");
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.doesNotMatch(JSON.stringify(await readState(root)), NO_SCIENCE_PASS);
  await assertRequestRecords(root, provider.requests);
  await assertInvariants(root);
});

for (const input of ["directed-graph observable", "recurrence-theory consequence"]) test(`source-only ${input}: recorded default reaches 05-08 and a bounded prerequisite check uses the normal tool path (SYNTHETIC)`, async t => {
  const { root, store, preserved, note } = await planningFixture(t, input);
  const goal = await readText(root, "run/user-goal.md"), goalMeta = await readBytes(root, "run/user-goal.json");
  const meta = JSON.parse(goalMeta.toString("utf8"));
  assert.equal(meta.submissionPotentialDefaulted, true, "the scientific priority is recorded as the program default, not a user statement");
  assert.equal(meta.researchQuestionGiven, false);
  assert.match(meta.submissionPotential, /seek an independent scientific addition with journal-submission potential/);
  assert.match(meta.submissionPotential, /actual contribution and suitability remain to be assessed/);
  assert.match(meta.submissionPotential, /explicit reproduction or verification aims take precedence/);
  const pilot = `${FIXTURE}\n${input}: this neutral prerequisite fixture was read; its possible scientific addition remains untested.\n`;
  await store.writeText("working/synthetic-prerequisite.txt", pilot);
  const calls = new Map<StageId, number>();
  const answers = new Map<string, string>();
  const finding = `${FIXTURE}\nA ready baseline and an unprepared useful-addition candidate remain distinct. The small prerequisite reading is not a novel result or proof; selection remains provisional.\n`;
  const tools = new ScriptedTools(async operation => {
    assert.equal(operation.tool, "read_file");
    assert.equal(operation.params.path, "working/synthetic-prerequisite.txt");
    return { outcome: "completed", summary: "SYNTHETIC prerequisite fixture read, not scientific feasibility established.", output: await store.readText(String(operation.params.path)) };
  });
  const provider = new ScriptedProvider(request => {
    assertActualGuidance(request);
    assert.ok(request.requestText.includes(goal), "the complete saved default is actually sent, not merely described in the charter");
    const ordinal = (calls.get(request.stageId) ?? 0) + 1;
    calls.set(request.stageId, ordinal);
    let text: string;
    if (request.stageId === "idea_confirmation" && ordinal === 1) {
      assert.ok(request.requestText.includes("Before rejecting a scientifically promising direction solely for missing preparation"));
      assert.ok(!request.requestText.includes(NO_TOOLS));
      text = toolBlock([{ tool: "read_file", path: "working/synthetic-prerequisite.txt" }], `${FIXTURE}\nInspect the available prerequisite before preferring the ready baseline.\n`);
    } else {
      assert.equal(ordinal, request.stageId === "idea_confirmation" ? 2 : 1, "no new planner, hidden replay or forced scientific re-ask");
      if (request.stageId === "idea_confirmation") assert.ok(request.requestText.includes(pilot), "the actual tool return reaches the selection continuation");
      text = structuredAnswer({ body: finding, note: `${note}${finding}`, issues: [finding] });
    }
    answers.set(request.callId, text);
    return { text, finishReason: "stop" };
  });
  keepRequests(root, `default-${input.replace(/ /g, "-")}`, provider);
  const engine = await LightweightEngine.open(root, { provider, tools, offeredTools: ["read_file"] });
  assert.equal((await engine.setStopBoundary("research_target_contract")).rejection, undefined);
  for (const stageId of IDEA_STAGES) {
    assert.equal((await engine.advance()).rejection, undefined);
    assert.equal(await readText(root, (await readDelivery(root, stageId)).bodyPath), finding);
    for (const [relative, bytes] of preserved) assert.deepEqual(await store.readBytes(relative), bytes, "constructed upstream records stay unchanged");
  }
  assert.equal(provider.count, 5);
  assert.equal(tools.count, 1);
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal((await readState(root)).position.stageId, "data_need_check");
  assert.ok(provider.requests.every(request => IDEA_STAGES.includes(request.stageId as IdeaStage)), "the fixture never requests stage 09");
  assert.equal(await readText(root, "run/user-goal.md"), goal);
  assert.deepEqual(await readBytes(root, "run/user-goal.json"), goalMeta);
  for (const request of provider.requests) assert.equal(await readText(root, callPaths(request.callId).answer), answers.get(request.callId));
  assert.doesNotMatch(JSON.stringify(await readState(root)), NO_SCIENCE_PASS);
  await assertRequestRecords(root, provider.requests);
  await assertInvariants(root);
});

test("late contribution failure at15-16: actual adverse evidence and bounded current-stage alternatives reach delivery without replay, result rewriting or a science-pass gate (SYNTHETIC)", async t => {
  const goal = "SYNTHETIC order-theory input: original threshold and sample remain fixed; a prior result may cover the proposed contribution.";
  const { root, store, preserved, note } = await planningFixture(t, "late-covered-increment", goal, 1, "derivation_review");
  const stages = ["derivation_review", "calculation_need_check"] as const;
  const paths = ["working/covered-comparison.txt", "working/different-question.txt"];
  for (const [index, relative] of paths.entries()) await store.writeText(relative, `${FIXTURE}\nCheck ${index + 1}: no independent contribution established; no numerical illustration repairs this gap.\n`);
  const calls = new Map<StageId, number>();
  const finding = `${FIXTURE}\nThe original contribution objective is unmet. The current-stage alternative also remains unresolved; the fixed threshold and sample are unchanged. This report preserves the failure and is not an originality pass.\n`;
  const tools = new ScriptedTools(async operation => {
    assert.equal(operation.tool, "read_file");
    assert.ok(paths.includes(String(operation.params.path)));
    return { outcome: "completed", summary: "SYNTHETIC bounded comparison only.", output: await store.readText(String(operation.params.path)) };
  });
  const provider = new ScriptedProvider(request => {
    assert.ok(stages.includes(request.stageId as typeof stages[number]), "no earlier stage is replayed and stage17 is not requested");
    const ordinal = (calls.get(request.stageId) ?? 0) + 1;
    calls.set(request.stageId, ordinal);
    const index = stages.indexOf(request.stageId as typeof stages[number]);
    assert.ok(request.requestText.includes(goal));
    assert.ok(request.requestText.includes("rather than only promising to replan in the report"));
    if (request.stageId === "derivation_review") assert.ok(request.requestText.includes("independent-contribution objective remains unmet"));
    else assert.ok(request.requestText.includes("extra numerical illustrations may explain a report but do not turn that outcome into original research"));
    if (ordinal === 1) {
      assert.ok(!request.requestText.includes(NO_TOOLS));
      if (index === 1) assert.ok(request.requestText.includes(finding), "the adverse derivation-review finding is actually available to calculation planning");
      return { text: toolBlock([{ tool: "read_file", path: paths[index] }], `${FIXTURE}\nOne bounded existing-tool check.\n`), finishReason: "stop" };
    }
    assert.equal(ordinal, 2);
    assert.ok(request.requestText.includes(NO_TOOLS), "the existing shared round limit forces an honest wrap-up, not another recovery loop");
    assert.ok(request.requestText.includes("no numerical illustration repairs this gap"));
    return { text: structuredAnswer({ body: finding, note: `${note}${finding}`, issues: [finding] }), finishReason: "stop" };
  });
  keepRequests(root, "late-covered-increment", provider);
  const engine = await LightweightEngine.open(root, { provider, tools, offeredTools: ["read_file"] });
  assert.equal((await engine.setStopBoundary("calculation_need_check")).rejection, undefined);
  for (const stageId of stages) {
    assert.equal((await engine.advance()).rejection, undefined);
    assert.equal(await readText(root, (await readDelivery(root, stageId)).bodyPath), finding);
    for (const [relative, bytes] of preserved) assert.deepEqual(await store.readBytes(relative), bytes, "no old body or delivery is changed");
  }
  assert.equal(provider.count, 4);
  assert.equal(tools.count, 2);
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal((await readState(root)).position.stageId, "programming_plan");
  const rounds = await readJson<RoundsFile>(root, "run/rounds.json");
  for (const stageId of stages) {
    assert.equal(rounds.byStage[stageId]?.answers.filter(answer => !answer.refunded).length, 1);
    assert.equal((await readMeta(root, provider.requests.filter(request => request.stageId === stageId).at(-1)!.callId)).wrapUp, "rounds_exhausted");
  }
  assert.deepEqual((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => ["rejection", "technical_pause", "local_defect"].includes(event.kind)), []);
  assert.doesNotMatch(JSON.stringify(await readState(root)), NO_SCIENCE_PASS);
  await assertRequestRecords(root, provider.requests);
  await assertInvariants(root);
});
