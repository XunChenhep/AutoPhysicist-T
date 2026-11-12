// The shrink ladder (implementation plan M4 item 4; charter 5, 7.1, 9.1). Triggers: a length rejection
// by the provider, the transport guard, or a local estimate over the limit declared for the model in
// model-limits.json. Order: level three in full -> its declared range or path; older revision-record
// entries -> paths (the newest stays); with a tool that reads task files offered, level two -> paths
// (M13a part A, decision D7: by role, the records summary first and the current manuscript's files last; a
// Manuscript Review request walking it is in manuscriptRegistry.test.ts);
// a request without such a tool keeps level two complete. The definition's ladder is full -> reduced ->
// paths (charter 5, 7.1); a shape that would change nothing is skipped, never sent as the same request
// again. The request lists what it does not provide complete and how to read it; nothing is cut
// silently; with no shape left a rejection pauses as context_rejected, whose three exits go through the
// same ladder. A declared estimate also guards Final Report API tool follow-ups at dispatch.
// Engineering fixtures only: synthetic text (one test uses the real English prose samples of
// helpers/tokenEstimateTexts.ts), no scientific content, no model call.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { callPaths, type InputEntry, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine, type EngineOptions } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { actionId, ladderActionsAfter, levelTwoLadderOrder, type MaterialItem } from "../../src/lightweight/materials.js";
import { estimateTokens, parseModelLimits, readModelLimits, type ModelLimitsReading } from "../../src/lightweight/modelLimits.js";
import { composeRequest } from "../../src/lightweight/request.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolOutputPath, toolRoundPaths } from "../../src/lightweight/toolRounds.js";
import type { ToolName } from "../../src/lightweight/toolRequests.js";
import { ProviderFailure, type CallMeta, type ProviderRequest, type RequestShape } from "../../src/lightweight/types.js";
import { LW, MODEL, startHarness } from "./helpers/lightweightHttp.js";
import { constructedFlow } from "./helpers/localConclusion.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { TOKEN_ESTIMATE_SAMPLES } from "./helpers/tokenEstimateTexts.js";
import { assertRequestRecords, isPause, newTask, readDelivery, readJson, readJsonLines, readState, readText, restart, tempDirectory } from "./helpers/taskFixture.js";

const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const TARGET: StageId = "idea_generation"; // stage 5: four delivered stages upstream
const FIXTURE = "SYNTHETIC SHRINK FIXTURE - NOT RESEARCH";
const BIG_FIRST_BODY = `${FIXTURE}\nfirst line of the first body\nsecond line\nthird line\n${"A long synthetic paragraph of the first stage body. ".repeat(4_000)}\n`;
/** Level three for the target stage: the first body in full (a line range on the ladder), the second body in full (a path on the ladder). */
const MATERIALS = { [TARGET]: { level3: [{ stage: "reference_intake", parts: ["body"], shrinkTo: { lines: [1, 3] } }, { stage: "source_resolution_digest", parts: ["body"] }] } };
const lengthRejection = () => new ProviderFailure("context_rejected", "HTTP 413: request too large", 413);
const guardRefusal = () => new ProviderFailure("context_rejected", "Transport guard: the request body is over the bytes this transport sends; it was not sent.", undefined, { transportGuard: true, localRefusal: true });

function upstreamAnswer(request: ProviderRequest, stageOneBody = BIG_FIRST_BODY): { text: string; finishReason: string } {
  const body = request.stageId === "reference_intake" ? stageOneBody : `${FIXTURE}\nBody of ${request.stageId}.\n`;
  return { text: structuredAnswer({ body, note: `${FIXTURE}\nResearch note after ${request.stageId}.\n`, issues: [`Issue recorded by ${request.stageId}.\n`],
    files: [{ name: `${request.stageId}-table.csv`, content: `x,y\n1,${STAGES.indexOf(request.stageId)}\n` }] }), finishReason: "stop" };
}

/**
 * A task with stages 1-4 delivered; requests of the target stage fail with the given failures (in
 * order) and are then answered. Tools are offered unless tools is false; stageOneBody replaces the body of stage 1.
 */
async function atTarget(t: TestContext, failures: (() => Error)[], options: EngineOptions & { withTools?: boolean; stageOneBody?: string } = {}) {
  const { root } = await newTask(t);
  const { withTools = true, stageOneBody, ...engineOptions } = options;
  let failed = 0;
  const provider = new ScriptedProvider(request => {
    if (request.stageId !== TARGET) return upstreamAnswer(request, stageOneBody);
    if (failed < failures.length) throw failures[failed++]();
    return { text: `${FIXTURE}\nDelivery of ${TARGET}.\n`, finishReason: "stop" };
  });
  const tools = withTools ? new ScriptedTools() : undefined;
  const engine = await LightweightEngine.open(root, { provider, materials: MATERIALS, ...(tools ? { tools } : {}), ...engineOptions });
  for (let index = 0; index < 4; index++) assert.deepEqual((await engine.advance()).view.position?.delivered, STAGES.slice(0, index + 1));
  return { root, provider, engine, tools, healthy: { provider, materials: MATERIALS, ...(tools ? { tools } : {}), ...engineOptions } };
}

const inventoryOf = (root: string, request: ProviderRequest) => readJson<InputInventory>(root, callPaths(request.callId).inputs);
const byPath = (inventory: InputInventory, relative: string) => inventory.entries.filter(entry => entry.path === relative);
const firstBody = `${stageDirectory("reference_intake")}/body.md`;
const secondBody = `${stageDirectory("source_resolution_digest")}/body.md`;
const previousBody = `${stageDirectory("literature_survey")}/body.md`;
const previousFile = `${stageDirectory("literature_survey")}/files/literature_survey-table.csv`;
const listingOf = (text: string) => text.slice(text.indexOf("## Materials not provided complete in this request"));

/** Every material the request names is either in it complete, shown in labelled ranges, or listed by path: nothing is cut silently. */
async function assertNothingSilent(root: string, request: ProviderRequest): Promise<void> {
  const inventory = await inventoryOf(root, request);
  const listing = listingOf(request.requestText);
  for (const entry of inventory.entries.filter(item => item.level === 2 || item.level === 3 || item.role === "revision_record")) {
    const whole = await fs.readFile(path.join(root, entry.path));
    if (entry.delivery === "provided") {
      const bytes = entry.range ? whole.subarray(entry.range.start, entry.range.end) : whole;
      assert.ok(request.requestText.includes(bytes.toString("utf8")), `${entry.path} provided complete`);
    } else if (entry.delivery === "partial") {
      for (const range of entry.ranges!) assert.ok(request.requestText.includes(whole.subarray(range.start, range.end).toString("utf8")), `${entry.path} bytes ${range.start}-${range.end} shown`);
      assert.ok(listing.includes(entry.path), `${entry.path} partial and listed`);
    } else {
      assert.equal(entry.delivery, "path_only");
      assert.ok(listing.includes(entry.path), `${entry.path} listed by path`);
      const bytes = entry.range ? whole.subarray(entry.range.start, entry.range.end) : whole;
      if (bytes.length > 200) assert.ok(!request.requestText.includes(bytes.toString("utf8")), `${entry.path} is not also sent in full`);
    }
  }
  await assertRequestRecords(root, [request]);
}

const revisionEntries = (inventory: InputInventory) => inventory.entries.filter(entry => entry.role === "revision_record");

async function assertReducedShape(root: string, request: ProviderRequest, tools: boolean): Promise<void> {
  const inventory = await inventoryOf(root, request);
  assert.equal(inventory.requestShape, "reduced");
  const [first] = byPath(inventory, firstBody);
  assert.deepEqual([first.level, first.delivery], [3, "partial"], "level three in full -> its declared line range");
  assert.match(request.requestText, /----- begin lines 1-3 of stages\/01-reference_intake\/body\.md/);
  assert.ok(!request.requestText.includes("A long synthetic paragraph"));
  assert.deepEqual(byPath(inventory, secondBody).map(entry => [entry.level, entry.delivery]), [[3, "path_only"]], "level three in full without a range -> path");
  const revision = revisionEntries(inventory);
  assert.deepEqual(revision.map(entry => entry.delivery), ["path_only", "provided"], "older revision entries (stages 1-3) by path, the newest (stage 4) complete");
  assert.match(listingOf(request.requestText), /revision record, older entries: Stage 01 Reference Intake \(reference_intake\); Stage 02 .*; Stage 03 /);
  assert.deepEqual(byPath(inventory, previousBody).map(entry => [entry.level, entry.delivery]), [[2, "provided"]], "level two stays complete at the reduced shape");
  assert.deepEqual(byPath(inventory, previousFile).map(entry => entry.delivery), ["provided"]);
  const listing = listingOf(request.requestText);
  assert.match(listing, tools ? /can be read with the read_file tool/ : /offers no tool that can read them/);
  assert.match(request.requestText, /## Previous request of this stage\n\nThe request of call call-[0-9a-f-]+ was rejected for its length/);
}

async function assertPathsShape(root: string, request: ProviderRequest): Promise<void> {
  const inventory = await inventoryOf(root, request);
  assert.equal(inventory.requestShape, "paths");
  assert.deepEqual([...byPath(inventory, previousBody), ...byPath(inventory, previousFile)].map(entry => [entry.level, entry.delivery]), [[2, "path_only"], [2, "path_only"]]);
  assert.ok(!request.requestText.includes(await readText(root, previousBody)), "level two went by path");
  assert.match(request.requestText, /The level-two materials of this stage go by path in this request/);
  assert.match(listingOf(request.requestText), /can be read with the read_file tool/);
}

for (const [trigger, failure] of [["a length rejection by the provider", lengthRejection], ["the transport guard", guardRefusal]] as const) {
  test(`${trigger}: the definition's ladder full -> reduced -> paths shrinks in charter order and lists what is not complete; with a reading tool level two goes by path at the third request; the third rejection pauses as context_rejected, and retry sends the paths shape again`, async t => {
    const { root, provider, engine } = await atTarget(t, [failure, failure, failure]);
    const paused = await engine.advance();
    assert.ok(isPause(paused.view, "context_rejected"), JSON.stringify(paused.view.machine));
    assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["retry", "retry_with_larger_model"], "level two already went by path: materials as paths would change nothing");
    const [full, reduced, paths] = provider.requests.slice(4);
    const fullInventory = await inventoryOf(root, full);
    assert.equal(fullInventory.requestShape, "full");
    assert.deepEqual(byPath(fullInventory, firstBody).map(entry => entry.delivery), ["provided"]);
    assert.ok(full.requestText.includes(BIG_FIRST_BODY), "the first request carries level three in full");
    assert.deepEqual(revisionEntries(fullInventory).map(entry => entry.delivery), ["provided"], "one entry per file while nothing is shrunk");
    await assertNothingSilent(root, full);
    await assertReducedShape(root, reduced, true);
    await assertNothingSilent(root, reduced);
    await assertPathsShape(root, paths);
    await assertNothingSilent(root, paths);
    const metas = await Promise.all([full, reduced, paths].map(request => readJson<{ status: string; notSent?: boolean; plan?: { resendOf?: { reason: string } } }>(root, callPaths(request.callId).meta)));
    assert.deepEqual(metas.map(meta => meta.status), ["no_response_confirmed", "no_response_confirmed", "no_response_confirmed"]);
    assert.deepEqual(metas.slice(1).map(meta => meta.plan?.resendOf?.reason), ["shrink", "shrink"]);
    if (trigger === "the transport guard") assert.ok(metas.every(meta => meta.notSent), "guarded requests never left the engine");
    const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
    assert.deepEqual(events.filter(event => event.kind === "technical_pause").map(event => event.kind === "technical_pause" && event.cause), ["context_rejected"]);
    assert.equal(events.filter(event => event.kind === "rejection").length, 0, "a length rejection is not an operation rejection");

    const retried = await engine.executeExit("retry");
    assert.deepEqual(retried.view.position?.delivered, STAGES.slice(0, 5));
    await assertPathsShape(root, provider.requests.at(-1)!);
    await assertNothingSilent(root, provider.requests.at(-1)!);
    assert.equal(provider.count, 8, "four stages, three rejected requests, one after the exit");
  });
}

test("a shape that would change nothing is skipped: the first stage pauses at its first length rejection instead of sending the same request again; the second stage goes straight to paths with a reading tool and pauses at once without one; after a model change the request claims no listing it does not have (M4 review)", async t => {
  const answer = (request: ProviderRequest) => upstreamAnswer(request);
  // First stage: no level two or three and no older revision entry; nothing on the ladder changes the request.
  const first = await newTask(t);
  let firstFailures = 1;
  const firstProvider = new ScriptedProvider(request => { if (firstFailures-- > 0) throw lengthRejection(); return answer(request); });
  const firstEngine = await LightweightEngine.open(first.root, { provider: firstProvider, tools: new ScriptedTools() });
  const firstPause = await firstEngine.advance();
  assert.ok(isPause(firstPause.view, "context_rejected"), JSON.stringify(firstPause.view.machine));
  assert.equal(firstProvider.count, 1, "no resend of an identical request");
  assert.deepEqual(firstPause.view.machine.kind === "technical_pause" && firstPause.view.machine.exits, ["retry", "retry_with_larger_model"], "materials as paths would change nothing");
  const larger = await firstEngine.executeExit("retry_with_larger_model", { modelId: "larger-declared-model" });
  assert.deepEqual(larger.view.position?.delivered, STAGES.slice(0, 1));
  const afterChange = firstProvider.requests[1].requestText;
  assert.match(afterChange, /## Previous request of this stage\n\nThe request of call call-[0-9a-f-]+ was rejected for its length \(HTTP 413\)\.\n/);
  assert.ok(!afterChange.includes("listed at the end") && !afterChange.includes("## Materials not provided complete"), "no listing is claimed, and there is none");

  // Second stage: level two is the first stage's delivery; reduced changes nothing, so the resend goes by paths with a reading tool.
  for (const withTools of [true, false]) {
    const second = await newTask(t);
    let failures = 0;
    const provider = new ScriptedProvider(request => {
      if (request.stageId === STAGES[1] && failures < 1) { failures++; throw lengthRejection(); }
      return answer(request);
    });
    const engine = await LightweightEngine.open(second.root, { provider, ...(withTools ? { tools: new ScriptedTools() } : {}) });
    await engine.advance();
    const view = (await engine.advance()).view;
    if (withTools) {
      assert.deepEqual(view.position?.delivered, STAGES.slice(0, 2), "the resend at the paths shape is delivered");
      const shapes = await Promise.all(provider.requests.slice(1).map(async request => (await inventoryOf(second.root, request)).requestShape));
      assert.deepEqual(shapes, ["full", "paths"], "reduced would change nothing and is skipped");
    } else {
      assert.ok(isPause(view, "context_rejected"), JSON.stringify(view.machine));
      assert.equal(provider.count, 2, "first stage, then one rejected request: without a reading tool no shape changes the second stage's request");
    }
  }
});

test("without tools (a wrap-up request) level two stays complete on the whole ladder, and context_rejected offers no materials-as-paths exit", async t => {
  const { root, provider, engine } = await atTarget(t, [lengthRejection, lengthRejection], { withTools: false });
  const paused = await engine.advance();
  assert.ok(isPause(paused.view, "context_rejected"));
  assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["retry", "retry_with_larger_model"]);
  await assertReducedShape(root, provider.requests[5], false);
  await assertNothingSilent(root, provider.requests[5]);

  // A wrap-up request at the paths shape (composed directly): level two complete, since the model could not read a path.
  const state = { ...(await readState(root)), requestShape: "paths" as RequestShape };
  const composed = await composeRequest(new FileRunStore(root), state, "call-00000000-0000-4000-8000-0000000000aa", "0.0.x", {
    plan: { purpose: "wrapup", wrapUpReason: "rounds_exhausted" }, offeredTools: [], withheld: { reason: "rounds_exhausted" }, roundsUsed: 8, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [],
    materialOverrides: MATERIALS,
  });
  assert.deepEqual(byPath(composed.inventory, previousBody).map(entry => entry.delivery), ["provided"], "a wrap-up keeps level two complete even at the paths shape");
  assert.deepEqual(byPath(composed.inventory, secondBody).map(entry => entry.delivery), ["path_only"], "level three still shrinks without tools");
  const withTools = await composeRequest(new FileRunStore(root), state, "call-00000000-0000-4000-8000-0000000000ab", "0.0.x", {
    plan: { purpose: "stage" }, offeredTools: ["read_file"], withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: MATERIALS,
  });
  assert.deepEqual(byPath(withTools.inventory, previousBody).map(entry => entry.delivery), ["path_only"]);
});

test("level two goes by path only with a tool that reads task files (charter 5): with list_files alone the paths shape changes nothing, is skipped, and context_rejected offers no materials-as-paths exit; the request says no offered tool can read the listed materials", async t => {
  const listOnly = await atTarget(t, [lengthRejection, lengthRejection, lengthRejection], { offeredTools: ["list_files"] });
  const paused = await listOnly.engine.advance();
  assert.ok(isPause(paused.view, "context_rejected"), JSON.stringify(paused.view.machine));
  assert.deepEqual(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits, ["retry", "retry_with_larger_model"]);
  assert.equal(listOnly.provider.count, 6, "full and reduced only");
  const reduced = listOnly.provider.requests[5];
  assert.deepEqual(byPath(await inventoryOf(listOnly.root, reduced), previousBody).map(entry => entry.delivery), ["provided"], "level two stays complete");
  assert.match(listingOf(reduced.requestText), /offers no tool that can read them/);
  // Composed directly at the paths shape: level two stays complete with list_files alone, goes by path with read_file.
  const state = { ...(await readState(listOnly.root)), requestShape: "paths" as RequestShape };
  const compose = (offeredTools: ToolName[]) => composeRequest(new FileRunStore(listOnly.root), state, "call-00000000-0000-4000-8000-0000000000ac", "0.0.x", {
    plan: { purpose: "stage" }, offeredTools, withheld: null, roundsUsed: 0, roundCap: 8, answerSoFar: [], continuation: null, toolRounds: [], materialOverrides: MATERIALS,
  });
  assert.deepEqual(byPath((await compose(["list_files", "search"])).inventory, previousBody).map(entry => entry.delivery), ["provided"]);
  assert.deepEqual(byPath((await compose(["list_files", "read_file"])).inventory, previousBody).map(entry => entry.delivery), ["path_only"]);
});

for (const exit of ["retry", "retry_with_larger_model", "materials_as_paths_and_retry"] as const) {
  test(`context_rejected exit ${exit} goes through the real ladder (M2 exit table rerun with the M4 ladder)`, async t => {
    // materials_as_paths_and_retry is offered only when the paths shape would change the request and the
    // ladder did not reach it: here a run whose ladder stops at reduced (a runtime override).
    const override = exit === "materials_as_paths_and_retry" ? { runtime: { shrinkLadder: ["full", "reduced"] as RequestShape[] } } : {};
    const rejections = exit === "materials_as_paths_and_retry" ? 2 : 3;
    const { root, provider, healthy } = await atTarget(t, Array.from({ length: rejections }, () => lengthRejection), override);
    const engine = await restart(root, healthy);
    const paused = await engine.advance();
    assert.ok(isPause(paused.view, "context_rejected"));
    assert.ok(paused.view.machine.kind === "technical_pause" && paused.view.machine.exits.includes(exit));
    const result = await engine.executeExit(exit, exit === "retry_with_larger_model" ? { modelId: "larger-declared-model" } : {});
    assert.equal(result.rejection, undefined);
    assert.deepEqual(result.view.position?.delivered, STAGES.slice(0, 5));
    assert.equal(provider.count, 4 + rejections + 1);
    const last = provider.requests.at(-1)!;
    const inventory = await inventoryOf(root, last);
    const expected = { retry: "paths", retry_with_larger_model: "full", materials_as_paths_and_retry: "paths" }[exit];
    assert.equal(inventory.requestShape, expected);
    if (expected === "paths") await assertPathsShape(root, last);
    if (exit === "retry_with_larger_model") {
      assert.equal(last.model.id, "larger-declared-model");
      assert.ok(last.requestText.includes(BIG_FIRST_BODY), "the new model's first request is complete");
    }
    await assertNothingSilent(root, last);
    const delivery = await readDelivery(root, TARGET);
    assert.equal(delivery.callIds[0], last.callId);
  });
}

function limits(modelId: string, inputTokens: number): ModelLimitsReading { return { limits: new Map([[modelId, { modelId, inputTokens }]]), problems: [] }; }

test("a declared model limit: the walk takes ladder steps in charter order until the local estimate fits, before anything is sent; the steps are recorded and listed", async t => {
  const probe = await atTarget(t, []);
  await probe.engine.advance();
  const fullEstimate = estimateTokens(probe.provider.requests[4].requestText);
  const { root, provider, engine } = await atTarget(t, [], { modelId: "limited-model", modelLimits: limits("limited-model", fullEstimate - 1_000) });
  assert.deepEqual((await engine.advance()).view.position?.delivered, STAGES.slice(0, 5));
  assert.equal(provider.count, 5, "nothing was rejected or resent: the walk arranged the request before it was sent");
  const inventory = await inventoryOf(root, provider.requests[4]);
  assert.equal(inventory.requestShape, "full");
  assert.deepEqual(inventory.limitWalk?.steps, [`level3:${firstBody}`], "the first step of the ladder was enough");
  assert.equal(inventory.limitWalk?.stillOver, false);
  assert.deepEqual(byPath(inventory, firstBody).map(entry => entry.delivery), ["partial"]);
  assert.deepEqual(byPath(inventory, secondBody).map(entry => entry.delivery), ["provided"], "later steps were not needed");
  assert.deepEqual(revisionEntries(inventory).map(entry => entry.delivery), ["provided"]);
  assert.match(listingOf(provider.requests[4].requestText), /the local estimate of this request exceeded the input limit declared for model limited-model/);
  await assertNothingSilent(root, provider.requests[4]);
  const delivery = await readDelivery(root, TARGET);
  assert.ok(delivery.localNotes.some(note => note.kind === "declared_limit" && note.text.includes("1 shrink-ladder step")));
});

test("M9 review G6: a request that is mostly English prose and fits the declared limit with a quarter to spare is sent complete; the estimate no longer counts prose about twice, which took a ladder step here", async t => {
  // The finding's case: level three of the stage is mostly English prose, and the model has a declared limit the request
  // fits. The prose is real text (the two prose samples of helpers/tokenEstimateTexts.ts, no research content), 80 times
  // (about 360,000 characters, so that the rest of the request, which the bound below counts at one token a byte, is a small part).
  const prose = TOKEN_ESTIMATE_SAMPLES.filter(sample => sample.kind === "prose");
  const repeats = 80;
  const proseText = prose.map(sample => sample.text).join("").repeat(repeats);
  const stageOneBody = `${FIXTURE}\nfirst line of the first body\nsecond line\nthird line\n${proseText}`;
  const probe = await atTarget(t, [], { stageOneBody });
  await probe.engine.advance();
  const requestText = probe.provider.requests[4].requestText;
  assert.ok(requestText.includes(proseText) && proseText.length > 0.85 * requestText.length, "the request is mostly the prose");
  // An upper bound on Claude's count of the request found without the estimate: the prose at the highest Claude/GPT-2
  // ratio M9 showed for prose (req-0001: 7,253 over 5,328; tokenEstimate.test.ts), each sample on its own (the samples
  // meet at line feeds, where GPT-2 splits anyway), and every other byte of the request as a token of its own.
  const proseTokens = Math.ceil((7_253 / 5_328) * repeats * prose.reduce((sum, sample) => sum + sample.gpt2Tokens, 0));
  const claudeAtMost = proseTokens + Buffer.byteLength(requestText, "utf8") - Buffer.byteLength(proseText, "utf8");
  const declared = Math.ceil(1.25 * claudeAtMost);
  const previousEstimate = Math.ceil(requestText.length / 2); // the request is ASCII; one token per two characters
  assert.equal(Buffer.byteLength(requestText, "utf8"), requestText.length, "an ASCII request");
  assert.ok(previousEstimate > declared, `the previous estimate (${previousEstimate}) was over the declared ${declared}, so it took a ladder step`);

  const { root, provider, engine } = await atTarget(t, [], { stageOneBody, modelId: "prose-model", modelLimits: limits("prose-model", declared) });
  assert.deepEqual((await engine.advance()).view.position?.delivered, STAGES.slice(0, 5));
  const inventory = await inventoryOf(root, provider.requests[4]);
  assert.deepEqual(inventory.limitWalk?.steps, [], "no ladder step");
  assert.equal(inventory.limitWalk?.stillOver, false);
  assert.ok(inventory.limitWalk!.estimatedTokens >= proseTokens, `the estimate (${inventory.limitWalk!.estimatedTokens}) still counts the prose at least at Claude's count (${proseTokens})`);
  assert.deepEqual(byPath(inventory, firstBody).map(entry => entry.delivery), ["provided"], "the prose is provided complete");
  assert.ok(provider.requests[4].requestText.includes(proseText));
  assert.ok(!(await readDelivery(root, TARGET)).localNotes.some(note => note.kind === "declared_limit"));
});

test("an estimate never refuses, withholds or pauses: over the declared limit after every step, the request is sent as it is and delivered; a later length rejection then pauses at once (the ladder is used up)", async t => {
  const { root, provider, engine } = await atTarget(t, [], { modelId: "tiny-model", modelLimits: limits("tiny-model", 10) });
  assert.deepEqual((await engine.advance()).view.position?.delivered, STAGES.slice(0, 5));
  const inventory = await inventoryOf(root, provider.requests[4]);
  assert.equal(inventory.limitWalk?.stillOver, true);
  assert.deepEqual(inventory.limitWalk?.steps, [`level3:${firstBody}`, `level3:${secondBody}`, "revision:0", "revision:1", "revision:2", `level2:${previousFile}`, `level2:${previousBody}`],
    "every step of the definition's ladder, in charter order: level three, then older revision entries oldest first, then level two by rendered occupancy (a reading tool is offered)");
  assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
  assert.ok((await readDelivery(root, TARGET)).localNotes.some(note => note.kind === "declared_limit" && /sent as it is \(an estimate never withholds a request\)/.test(note.text)));
  const rejected = await atTarget(t, [lengthRejection], { modelId: "tiny-model", modelLimits: limits("tiny-model", 10) });
  const paused = await rejected.engine.advance();
  assert.ok(isPause(paused.view, "context_rejected"), "the walk had already taken every step, so the rejection pauses without a resend");
  assert.equal(rejected.provider.count, 5);
  const noTools = await atTarget(t, [], { modelId: "tiny-model", modelLimits: limits("tiny-model", 10), withTools: false });
  await noTools.engine.advance();
  assert.deepEqual((await inventoryOf(noTools.root, noTools.provider.requests[4])).limitWalk?.steps, [`level3:${firstBody}`, `level3:${secondBody}`, "revision:0", "revision:1", "revision:2"],
    "without a reading tool level two is not on the walk");
});

test("Final Report API tool follow-up over the declared limit pauses before transport and survives restart without replay", async t => {
  const appData = await tempDirectory(t);
  const fixture = await constructedFlow(t, { delivered: 24 });
  const taskId = path.basename(fixture);
  const root = path.join(appData, "lightweight", "tasks", taskId);
  await fs.mkdir(path.dirname(root), { recursive: true });
  await fs.cp(fixture, root, { recursive: true });
  await new LightweightEngine(root).setModel(MODEL.id);
  const store = new FileRunStore(root);
  const limitsFile = path.join(appData, "lightweight", "model-limits.json");
  const setLimit = async (inputTokens: number) =>
    fs.writeFile(limitsFile, JSON.stringify({ schemaVersion: 1, models: { [MODEL.id]: { inputTokens } } }));
  const output = "Neutral tool output saved before the capacity pause.\n";
  await setLimit(1_000);
  const tools = new ScriptedTools(() => ({ outcome: "completed", summary: "Neutral capacity fixture.", output }));
  const h = await startHarness(t, { appData, tools });
  h.fetch.script = (_text, number) => ({ content: number === 1 ? toolBlock([{ tool: "list_files" }]) : "# Unexpected second request\n" });
  const endpoint = `${LW}/tasks/${taskId}`;
  assert.equal((await h.call("POST", `${endpoint}/messages`, { content: "1" })).status, 202);
  await h.service.idle();

  const beforeRestart = await readState(root);
  assert.equal(beforeRestart.machine.kind, "technical_pause");
  if (beforeRestart.machine.kind !== "technical_pause") assert.fail("expected an input capacity pause");
  assert.equal(beforeRestart.machine.cause, "context_rejected");
  assert.match(beforeRestart.machine.detail, /limit 1000\).*request was not sent/i);
  assert.deepEqual(beforeRestart.position, { stageId: "final_report", delivered: STAGES.slice(0, 24) });
  assert.equal(h.fetch.count, 1, "the first request reaches transport even when its own estimate exceeds the limit");
  assert.equal(tools.count, 1);
  const blockedId = beforeRestart.openCall!.callId;
  const blockedPaths = callPaths(blockedId);
  const blocked = await readJson<CallMeta>(root, blockedPaths.meta);
  assert.equal(blocked.status, "no_response_confirmed");
  assert.equal(blocked.notSent, true);
  assert.equal(blocked.confirmedFailure?.kind, "context_rejected");
  assert.equal(blocked.sentWith, undefined);
  assert.deepEqual(blocked.history.map(({ status }) => status), ["prepared", "no_response_confirmed"]);
  assert.ok(blocked.offeredTools?.includes("read_file"));
  const request = await readText(root, blockedPaths.request);
  const inventory = await readJson<InputInventory>(root, blockedPaths.inputs);
  assert.ok(inventory.limitWalk?.stillOver);
  assert.ok(estimateTokens(request) > 1_000);
  const originalCall = blocked.plan!.afterToolRound!;
  const operation = toolRoundPaths(originalCall).op(1);
  const savedOperation = await readText(root, operation);
  assert.equal(JSON.parse(savedOperation).status, "result_saved");
  assert.equal(await readText(root, toolOutputPath(originalCall, 1)), output);
  assert.equal(await store.exists(`service/timers/${originalCall}.json`), true);
  assert.equal(await store.exists(`service/timers/${blockedId}.json`), false);
  assert.equal(await store.exists(".engine-lock"), false);
  const used = (await h.call("GET", endpoint)).body.usage.calls;
  assert.deepEqual([used.sent, used.notSent], [25, 1]);
  await h.close();

  // Simulate an interruption between saving the local refusal and writing the pause state.
  await store.writeState({ ...beforeRestart, machine: { kind: "executing", activity: "model_call" } });
  const restarted = await startHarness(t, { appData, tools });
  assert.deepEqual((await readState(root)).machine, beforeRestart.machine);
  assert.equal(restarted.fetch.count, 0);
  assert.equal(await store.exists(".engine-lock"), false);
  assert.equal(await store.exists(`service/timers/${blockedId}.json`), false);

  // The existing explicit exit can continue under a suitable configured limit, preserving the tool result.
  await setLimit(96_000);
  assert.equal((await restarted.call("POST", `${endpoint}/exit`, { exitId: "retry" })).status, 202);
  await restarted.service.idle();
  assert.equal(restarted.fetch.count, 1);
  assert.equal(tools.count, 1, "retry does not rerun the completed tool round");
  assert.equal((await readState(root)).machine.kind, "flow_complete");
  assert.equal(await readText(root, operation), savedOperation);
  assert.equal(await readText(root, toolOutputPath(originalCall, 1)), output);
  assert.deepEqual(await readJson<CallMeta>(root, blockedPaths.meta), blocked);
});

test("model-limits.json: absent or empty declares nothing; a declared limit applies to the next request; a malformed file declares nothing and is noted, never a pause; the estimate is conservative for non-ASCII text", async t => {
  const directory = await tempDirectory(t);
  const file = path.join(directory, "model-limits.json");
  assert.deepEqual((await readModelLimits(file)).limits.size, 0, "absent");
  await fs.writeFile(file, "");
  assert.deepEqual([(await readModelLimits(file)).limits.size, (await readModelLimits(file)).problems], [0, []], "empty = not declared");
  await fs.writeFile(file, "{}\n");
  assert.equal((await readModelLimits(file)).limits.size, 0);
  assert.deepEqual([...parseModelLimits(JSON.stringify({ schemaVersion: 1, models: { a: { inputTokens: 1000 }, b: { contextTokens: 2000 }, c: { inputTokens: -1 } } })).limits.values()],
    [{ modelId: "a", inputTokens: 1000 }, { modelId: "b", inputTokens: 2000 }]);
  assert.match(parseModelLimits(JSON.stringify({ models: { c: { inputTokens: "big" } } })).problems[0], /models\.c declares no positive integer/);
  assert.equal(estimateTokens("abcd ".repeat(10)), 20, "a four-letter word counts two tokens and a single space none (M9 review G6; the estimate is tested in tokenEstimate.test.ts)");
  assert.equal(estimateTokens("公式".repeat(10)), 20);

  const { root, provider, engine } = await atTarget(t, [], { modelId: "file-model", modelLimits: file });
  await fs.writeFile(file, "{ this is not json");
  assert.deepEqual((await engine.advance()).view.position?.delivered, STAGES.slice(0, 5));
  const inventory = await inventoryOf(root, provider.requests[4]);
  assert.equal(inventory.limitWalk, undefined, "a malformed file declares nothing");
  assert.ok((await readDelivery(root, TARGET)).localNotes.some(note => note.kind === "model_limits" && /not JSON/.test(note.text)));
  await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, models: { "file-model": { inputTokens: 10 } } }));
  await engine.advance();
  const next = await inventoryOf(root, provider.requests[5]);
  assert.equal(next.limitWalk?.declaredInputTokens, 10, "an edit of the file applies to the next request");
  await fs.writeFile(file, "");
  await engine.advance();
  assert.equal((await inventoryOf(root, provider.requests[6])).limitWalk, undefined, "empty again: nothing is declared");
});

test("level-two ladder keeps summary first, previous body just before manuscript, and manuscript last; ordinary items release rendered net occupancy first with stable ties", () => {
  const item = (key: string, role: MaterialItem["role"], level: 2 | 3 = 2): MaterialItem => ({ key, level, role, label: key, provide: "full", shrinkTo: null, listed: false,
    file: { path: key, bytes: Buffer.from("x"), size: 1, unavailable: null, fileType: "text" } });
  const items = [item("paper.tex", "manuscript_file"), item("refs.bib", "manuscript_file"), item("draft/body.md", "previous_stage_body"), item("draft/table.csv", "previous_stage_file"),
    item("synthesis/body.md", "stage_material"), item("upstream/body.md", "other_material", 3), item("summary.md", "records_summary")];
  assert.deepEqual(levelTwoLadderOrder(items).map(entry => entry.key), ["summary.md", "synthesis/body.md", "draft/table.csv", "draft/body.md", "paper.tex", "refs.bib"]);
  assert.deepEqual(ladderActionsAfter("full", ["full", "reduced", "paths"], items, 2, true).map(actionId),
    ["level3:upstream/body.md", "revision:0", "level2:summary.md", "level2:synthesis/body.md", "level2:draft/table.csv", "level2:draft/body.md", "level2:paper.tex", "level2:refs.bib"]);
  // Equal path/label lengths and byte occupancy keep the gathered order across ordinary roles.
  assert.deepEqual(levelTwoLadderOrder([item("b", "stage_material"), item("a", "previous_stage_file")]).map(entry => entry.key), ["b", "a"]);
  // Without a reading tool level two is not on the ladder. With it, ordinary items use rendered occupancy even without the special roles.
  assert.deepEqual(ladderActionsAfter("full", ["full", "reduced", "paths"], items, 0, false).map(actionId), ["level3:upstream/body.md"]);
  assert.deepEqual(levelTwoLadderOrder(items.filter(entry => entry.role !== "records_summary" && entry.role !== "manuscript_file")).map(entry => entry.key),
    ["synthesis/body.md", "draft/table.csv", "draft/body.md"]);
});

test("revision entries by path carry their ranges; the inventory names each range so it can be read back exactly", async t => {
  const { root, provider, engine } = await atTarget(t, [lengthRejection, lengthRejection, lengthRejection]);
  await engine.advance();
  const inventory = await inventoryOf(root, provider.requests[5]);
  const entries: InputEntry[] = revisionEntries(inventory);
  const record = await fs.readFile(path.join(root, "run/revision-record.md"));
  assert.equal(entries[0].range!.start, 0);
  assert.equal(entries[0].range!.end, entries[1].range!.start, "the path range and the complete range tile the record");
  assert.equal(entries[1].range!.end, record.length);
  assert.match(entries[0].note ?? "", /older entries by path/);
  const listing = listingOf(provider.requests[5].requestText);
  assert.ok(listing.includes(`run/revision-record.md bytes 0-${entries[0].range!.end}`));
});
