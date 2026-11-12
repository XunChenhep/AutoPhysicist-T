// V3 prompt-bearing harness (implementation plan M4 acceptance "提示承载"; charter 12): the real
// engine, driven with scripted answers through a constructed upstream (label: 构造 / constructed), reaches
// each of the 25 stages, and every actual request of each stage is checked for what the flow definition
// says it must carry: the stage task text; the common blocks wired to the stage in definition.json, in
// order; a capability statement that matches the tools actually offered (a wrap-up request says no tools
// are offered); the remaining budget and the writing reserve (M12a part B: the values of the budget recorded in
// the request's inputs.json, and the reserve released as each writing stage begins); the user goal record; the revision record;
// the anchor after research_target_contract; and the optional-marker paragraph (format and the separator
// glossary). What the texts say is read from the generated definition, so the harness keeps working
// when stage texts change; where the charter puts each duty block is pinned here independently of the
// definition (CHARTER_BLOCKS; M4 review), so a definition that drops one fails even when its wiring and
// its requests agree. It checks what the requests carry, never what an author writes.
// Set LW_PROMPT_EVIDENCE to a directory to keep every request of the run there (stage-NN-<id>-<k>.md).
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { LIGHTWEIGHT_FLOW } from "../../src/generated/lightweightFlow.generated.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { commonTemplate, commonWiring, fillCommon, stageBlocks } from "../../src/lightweight/commonBlocks.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { blockValues, budgetValues, capabilitySection, deliveryFormat, type RequestContext } from "../../src/lightweight/request.js";
import { ANCHOR_PATH } from "../../src/lightweight/researchRecords.js";
import { RUNTIME_DEFAULTS } from "../../src/lightweight/runtimeDefaults.js";
import { LIGHTWEIGHT_STAGES, stageIndex, stageLabel, type StageId } from "../../src/lightweight/stages.js";
import { TOOL_NAMES, type ToolName } from "../../src/lightweight/toolRequests.js";
import type { CallMeta, ProviderRequest, WrapUpReason } from "../../src/lightweight/types.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, assertRequestRecords, exists, newTask, readJson, readText } from "./helpers/taskFixture.js";

const RC_INDEX = stageIndex("research_target_contract");
const REQUEST_LIMIT = 1_000;
const WRITING_RESERVE = 3;
/** Tool sets offered by turns, so the capability statement is checked against different actual tools. */
const TOOL_SETS: readonly (readonly ToolName[])[] = [TOOL_NAMES, ["list_files", "read_file"], ["search", "acquire", "read_file", "write_file", "python"]];
/** Common texts the engine sends by itself (templates and the blocks it must always state); every other common text must be wired to a stage. */
const ENGINE_TEXTS = new Set(["tools-offered", "tools-not-offered", "wrap-up", "delivery-format", "continuation", "capabilities", "budget", "format",
  "previous-request", "previous-rejected-for-length", "previous-materials-listed", "previous-not-sent", "previous-not-processed", "previous-author-no-answer", "previous-outcome-unknown", "previous-cut-off",
  "materials-listing", "materials-read-with-tool", "materials-no-read-tool", "level-two-by-path", "anchor-same-as-note",
  // M10a part B: level one of a linked run's first stage (linkedRun.test.ts, promptBearingIdea.test.ts).
  "linked-run",
  // M11a: the local records (every request; recordsSummary.test.ts).
  "local-records",
  // M11a, definition 0.6.0 (M10b P1): the next stage after the first line of every request (promptBearingData.test.ts).
  "next-stage", "last-stage",
  // Flow 1.5.0 (F2): the last section of every request, and where level two's records summary is (requestStablePrefix.test.ts).
  "request-status", "records-summary-at-end",
  // Flow 1.5.0 (F4): the grouped listing of source files under sources/ and where the lines it replaces are (sourceGroupedListing.test.ts).
  "materials-sources-grouped", "materials-sources-read", "materials-sources-no-read", "materials-sources-list"]);

/**
 * Charter duties pinned independently of definition.json (M4 review): which stages must carry the
 * block of each duty, read from the charter, not from the wiring under test. honesty (charter 5, 7, 8),
 * science-floor (3.1) and revisions (6, 9.3) in every stage; increment (3.2) from Idea Generation on except the lightweight Computation Review;
 * writing-honesty (8) in the three manuscript stages and the Final Report; review-criteria (8.1) in the
 * three scientific review stages. The lightweight Computation Review keeps its explicit unexamined-science scope. A definition that drops one of them fails here even when its wiring and its
 * requests agree with each other.
 */
const REVIEW_STAGES: readonly StageId[] = ["derivation_review", "manuscript_review", "journal_fit_review"];
const CHARTER_BLOCKS: Readonly<Record<string, (stageId: StageId) => boolean>> = {
  honesty: () => true,
  "science-floor": () => true,
  revisions: () => true,
  increment: stageId => stageId !== "computation_review" && stageIndex(stageId) >= stageIndex("idea_generation"),
  "writing-honesty": stageId => stageIndex(stageId) >= stageIndex("manuscript_draft"),
  "review-criteria": stageId => REVIEW_STAGES.includes(stageId),
};

test("charter duties are wired where the charter puts them, in the generated module and in definition.json (pinned independently of the definition)", async () => {
  const source = JSON.parse(await fs.readFile(new URL("../../../shared/lightweight-flow/definition.json", import.meta.url), "utf8")) as { commonBlocks?: { stages?: Record<string, string[]> } };
  for (const stage of LIGHTWEIGHT_STAGES) {
    for (const [block, required] of Object.entries(CHARTER_BLOCKS)) {
      if (!required(stage.id)) continue;
      assert.ok(stageBlocks(stage.id).includes(block), `generated module: ${stage.id} carries ${block}`);
      assert.ok(source.commonBlocks?.stages?.[stage.id]?.includes(block), `definition.json: ${stage.id} carries ${block}`);
    }
  }
  for (const block of ["increment", "review-criteria"]) {
    assert.ok(!stageBlocks("computation_review").includes(block), "light review does not inherit a new-contribution search or strict-science review duty");
    assert.ok(!source.commonBlocks?.stages?.computation_review?.includes(block));
  }
  assert.match(LIGHTWEIGHT_FLOW.stageTexts.computation_review, /Perform a lightweight check of the computation deliverables/);
  assert.match(LIGHTWEIGHT_FLOW.stageTexts.computation_review, /This stage does not perform the strict independent scientific review/);
});

interface Seen { request: ProviderRequest; meta: CallMeta; inputs: InputInventory; sentBefore: number; goal: string; revision: string | null; anchor: string | null }

test("every common text of the definition is sent: the engine states it itself or definition.json commonBlocks wires it to a stage", () => {
  const wiring = commonWiring();
  const wired = new Set([...Object.values(wiring.stages).flatMap(names => [...(names ?? [])]), ...wiring.wrapUpRequests]);
  for (const name of Object.keys(LIGHTWEIGHT_FLOW.commonTexts)) {
    if (ENGINE_TEXTS.has(name) || name.startsWith("reason-")) continue;
    assert.ok(wired.has(name), `common text ${name} is wired by definition.json commonBlocks (stages.<stageId> or wrapUpRequests); otherwise no request carries it`);
  }
});

test("prompt-bearing (constructed): each actual request of each of the 25 stages carries its stage text, wired blocks, capability statement, budget, goal, revision record, anchor and optional-marker paragraph", async t => {
  const { root } = await newTask(t, { userGoal: { focusOrExclusions: "Constructed prompt-bearing fixture: no research." } });
  const seen: Seen[] = [];
  const provider = new ScriptedProvider(async request => {
    const meta = await readJson<CallMeta>(root, callPaths(request.callId).meta);
    seen.push({
      request, meta, inputs: await readJson<InputInventory>(root, callPaths(request.callId).inputs), sentBefore: seen.length, goal: await readText(root, "run/user-goal.md"),
      revision: await exists(root, "run/revision-record.md") ? await readText(root, "run/revision-record.md") : null,
      anchor: await exists(root, ANCHOR_PATH) ? await readText(root, ANCHOR_PATH) : null,
    });
    // The first request of a stage offers tools: one tool round. The next one is the wrap-up (round cap 1).
    return meta.offeredTools?.length ? { text: toolBlock([{ tool: "read_file", path: "run/user-goal.md" }]), finishReason: "stop" } : constructedAnswer(request);
  });
  const tools = new ScriptedTools();
  let engine = await LightweightEngine.open(root, { provider, tools, offeredTools: TOOL_SETS[0] });
  await engine.setRequestLimit(REQUEST_LIMIT);
  await engine.setRunConfig({ roundCap: 1, writingReserveRequests: WRITING_RESERVE });
  for (const [index, stage] of LIGHTWEIGHT_STAGES.entries()) {
    engine = await LightweightEngine.open(root, { provider, tools, offeredTools: TOOL_SETS[index % TOOL_SETS.length] });
    const result = await engine.advance();
    assert.equal(result.rejection, undefined);
    assert.equal(result.view.position?.delivered.at(-1), stage.id, `stage ${index + 1} delivered: ${JSON.stringify(result.view.machine)}`);
  }
  assert.equal(seen.length, 50, "two requests per stage: one offering tools, one wrap-up");
  await assertInvariants(root);
  await assertRequestRecords(root, seen.map(item => item.request));
  const evidence = process.env.LW_PROMPT_EVIDENCE;
  if (evidence) {
    await fs.mkdir(evidence, { recursive: true });
    for (const [position, item] of seen.entries())
      await fs.writeFile(path.join(evidence, `stage-${String(stageIndex(item.request.stageId) + 1).padStart(2, "0")}-${item.request.stageId}-${position % 2 + 1}.md`), item.request.requestText);
  }

  for (const [index, stage] of LIGHTWEIGHT_STAGES.entries()) {
    const requests = seen.filter(item => item.request.stageId === stage.id);
    await t.test(`stage ${String(index + 1).padStart(2, "0")} ${stage.id}: the stage task text of the definition is in every request`, () => {
      const stageText = (LIGHTWEIGHT_FLOW.stageTexts as Readonly<Record<string, string>>)[stage.id];
      assert.ok(stageText, `definition ${LIGHTWEIGHT_FLOW.version} has no stage task text for ${stage.id} (shared/lightweight-flow/stages/${String(index + 1).padStart(2, "0")}-${stage.id}.md)`);
      for (const item of requests) assert.ok(item.request.requestText.includes(stageText.trimEnd()), `${item.request.callId}: the stage task text`);
    });
    await t.test(`stage ${String(index + 1).padStart(2, "0")} ${stage.id}: wired blocks, capability, budget, goal, revision record, anchor and optional markers`, () => {
      assert.equal(requests.length, 2);
      for (const [position, item] of requests.entries()) checkRequest(stage.id, index, position, item);
    });
  }
});

function checkRequest(stageId: StageId, index: number, position: number, item: Seen): void {
  const text = item.request.requestText;
  const where = `${stageId} request ${position + 1} (${item.request.callId})`;
  const offered = (item.meta.offeredTools ?? []) as ToolName[];
  const wrapUp = (item.meta.wrapUp ?? null) as WrapUpReason | null;
  assert.equal(position === 0 ? offered.length > 0 : wrapUp === "rounds_exhausted", true, `${where}: the first request offers tools, the second is the wrap-up`);
  const context: RequestContext = {
    plan: item.meta.plan ?? { purpose: "stage" }, offeredTools: offered, withheld: offered.length ? null : { reason: wrapUp ?? "no_tools_configured" },
    roundsUsed: position, roundCap: 1, answerSoFar: [], continuation: null, toolRounds: [],
    // M12a part B (decision D20): the budget judged when the request was prepared, as its inputs.json records it.
    budget: item.inputs.budget,
  };

  // Capability statement for the tools actually offered; a wrap-up says no tools are offered.
  assert.ok(text.includes(capabilitySection(context)), `${where}: the capability statement for the actual tools`);
  for (const tool of TOOL_NAMES) assert.equal(text.includes(`\n- ${tool}: `), offered.includes(tool), `${where}: tool ${tool} is listed exactly when it is offered`);
  if (!offered.length) {
    assert.ok(text.includes(fillCommon("tools-not-offered", { reason: fillCommon("reason-rounds-exhausted", { roundsUsed: 1, roundCap: 1 }) })), `${where}: the wrap-up says no tools are offered, and why`);
    for (const name of commonWiring().wrapUpRequests) assert.ok(text.includes(fillCommon(name, {})), `${where}: wrap-up block ${name}`);
  }

  // The wired blocks of the stage, in the order the definition lists them.
  const values = blockValues(context, stageId, LIGHTWEIGHT_FLOW.version);
  let cursor = -1;
  for (const name of stageBlocks(stageId)) {
    const expected = name === "capabilities" ? capabilitySection(context) : name === "delivery-format" ? deliveryFormat() : fillCommon(name, values);
    const at = text.indexOf(expected);
    assert.ok(at >= 0, `${where}: wired block ${name}`);
    assert.ok(at > cursor, `${where}: wired block ${name} comes after the previous wired block`);
    cursor = at;
  }

  // The charter duties pinned above, whatever the wiring says.
  for (const [block, required] of Object.entries(CHARTER_BLOCKS))
    if (required(stageId)) assert.ok(text.includes(fillCommon(block, values)), `${where}: the charter duty block ${block}`);

  // Budget: the remaining budget and the writing reserve, as they were when the request was prepared (M12a part B: the budget
  // recorded in the request's inputs.json, whose two values the budget block states).
  const snapshot = item.inputs.budget;
  assert.ok(snapshot, `${where}: inputs.json records the budget the request states`);
  assert.deepEqual([snapshot.requests.limit, snapshot.requests.used, snapshot.stageId], [REQUEST_LIMIT, item.sentBefore, stageId], `${where}: the budget judged for this request`);
  const budget = budgetValues(context.budget);
  assert.ok(text.includes(budget.remainingBudget) && text.includes(budget.writingReserve), `${where}: remaining budget (${budget.remainingBudget}) and writing reserve`);
  assert.ok(budget.remainingBudget.startsWith(`requests: ${REQUEST_LIMIT - item.sentBefore} of ${REQUEST_LIMIT} remain`));
  if (commonTemplate("budget") !== null) assert.ok(text.includes(fillCommon("budget", values)), `${where}: the budget block`);
  // The writing reserve (decision D8): divided among the release stages, each part released once its stage begins; the requests of a
  // writing stage say what is still kept and what was released.
  const releaseStages = RUNTIME_DEFAULTS.budget.reserveReleaseStages;
  const released = releaseStages.filter(stage => stageIndex(stage) <= index);
  assert.deepEqual(snapshot.requests.reserve.items.filter(part => part.released).map(part => part.stageId), released, `${where}: the reserve parts released by now`);
  assert.equal(snapshot.requests.reserve.held, snapshot.requests.reserve.items.filter(part => !part.released).reduce((sum, part) => sum + part.amount, 0));
  if (released.length) assert.ok(budget.writingReserve.includes(`released as their stages began (${released.map(stage => `${stageLabel(stage)} ${stage === releaseStages[0] ? 0 : 1}`).join(", ")})`), `${where}: the released parts are named: ${budget.writingReserve}`);
  else assert.equal(budget.writingReserve, `requests: ${WRITING_RESERVE} kept (${releaseStages.map((stage, part) => `${stageLabel(stage)} ${part ? 1 : 0}`).join(", ")}); cost: not set; time: not set`);

  // The optional-marker paragraph: the separator glossary, after the answer-format block when the definition has one.
  const glossary = text.indexOf(deliveryFormat());
  assert.ok(glossary >= 0, `${where}: the separator glossary`);
  if (commonTemplate("format") !== null) {
    const format = text.indexOf(fillCommon("format", values));
    assert.ok(format >= 0 && format < glossary, `${where}: the format block, then the separator glossary`);
  }

  // Level one: the user goal record verbatim, the revision record as registered, the anchor after Research Contract.
  assert.ok(text.includes(`## User goal record (run/user-goal.md)\n\n${item.goal}`), `${where}: the user goal record verbatim`);
  if (item.revision === null) assert.ok(text.includes("## Revision record\n\nNo entries yet."), `${where}: no revision entries yet`);
  else assert.ok(text.includes(item.revision), `${where}: the revision record as registered`);
  const anchorHeading = "## Anchor research note (run/anchor-research-note.md)";
  if (index > RC_INDEX) {
    assert.ok(item.anchor !== null && text.includes(anchorHeading) && text.includes(item.anchor), `${where}: the anchor research note after Research Contract`);
  } else assert.ok(!text.includes(anchorHeading), `${where}: no anchor before Research Contract is delivered`);
}
