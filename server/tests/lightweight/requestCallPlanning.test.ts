// SYNTHETIC / NOT RESEARCH. Offline call-planning regression through the production engine.
// A directly constructed PE boundary has no upstream sent calls: no historical usage is reset,
// copied away or represented as free. Only scripted model answers and a local synthetic read run.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { readUsage } from "../../src/lightweight/budget.js";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { writeRegistry, type DeliveryRecord } from "../../src/lightweight/commit.js";
import { fillCommon } from "../../src/lightweight/commonBlocks.js";
import type { EngineView } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { buildStamp, currentBuildIdentity } from "../../src/lightweight/identity.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { writeReviewerModel } from "../../src/lightweight/reviewer.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { toolRoundPaths, type ToolOpRecord } from "../../src/lightweight/toolRounds.js";
import { SourceTools } from "../../src/lightweight/tools/sources.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { ScriptedProvider, syntheticAnswer } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import {
  assertInvariants, assertRequestRecords, callIdsOnDisk, copyTask, exists, isPause, newTask,
  readDelivery, readJson, readJsonLines, readMeta, readState, readText, restart,
} from "./helpers/taskFixture.js";

const FIXTURE = "SYNTHETIC REQUEST CALL PLANNING FIXTURE - NOT RESEARCH";
const PE = "program_execution", CR = "computation_review";
const AUTHOR = "synthetic-call-planning-author", REVIEWER = "synthetic-call-planning-reviewer";
const LOCAL_PATH = "working/call-planning-control.txt";
const LOCAL_TEXT = `${FIXTURE}\nA local read is not a scientific computation or control.\n`;
const UNTESTED = `${FIXTURE}\nThe planned claim and critical control remain untested. No scientific result is established.\n`;
const noSciencePass = /"(?:scientific|novelty|evidence|reproducibility|independentControl)[^"]*(?:pass|accept)[^"]*"\s*:/i;

/** Minimal, explicit upstream records, not eighteen fake model requests or science acceptances. */
async function peBoundary(t: TestContext): Promise<string> {
  const { root } = await newTask(t, { researchNote: `${FIXTURE}\n`, modelId: AUTHOR, roundCap: 8 });
  const store = new FileRunStore(root);
  const state = await readState(root);
  const prefix = LIGHTWEIGHT_STAGES.slice(0, stageIndex(PE));
  for (const [index, stage] of prefix.entries()) {
    const bodyPath = `${stageDirectory(stage.id)}/body.md`;
    const body = `${FIXTURE}\nConstructed upstream material for ${stage.id}; no model request or scientific execution.\n`;
    await store.writeText(bodyPath, body);
    const record: DeliveryRecord = {
      schemaVersion: 1, stageId: stage.id, stageNumber: index + 1, callIds: [], stageCallIds: [], rawAnswerPaths: [], bodyPath,
      researchNote: { givenSeparately: false, path: "run/current-research.md" }, issuesAndRevisions: { givenSeparately: false, path: null },
      files: [], fileSha256: { [bodyPath]: createHash("sha256").update(body).digest("hex") }, fileBlocks: [], manuscriptFiles: [],
      incomplete: false, author: null, model: { id: "constructed-upstream-not-a-model-call" }, localNotes: [], pdf: { status: "pending" },
      deliveredAt: state.updatedAt, ...buildStamp(currentBuildIdentity()),
    };
    await store.writeJson(`${stageDirectory(stage.id)}/delivery.json`, record);
  }
  await store.writeText(LOCAL_PATH, LOCAL_TEXT);
  const delivered = prefix.map(stage => stage.id);
  await writeRegistry(store, delivered, PE);
  await store.writeState({ ...state, position: { stageId: PE, delivered }, machine: { kind: "waiting_user", reason: "between_stages" } });
  await writeReviewerModel(store, REVIEWER, state.updatedAt);
  assert.equal((await readUsage(store)).calls.sent, 0, "the constructed boundary has no charged upstream requests");
  return root;
}

async function branch(t: TestContext, template: string, requestLimit: number | null, useTool: boolean, costLimit: number | null = null) {
  const root = await copyTask(t, { root: template });
  const requests: ProviderRequest[] = [];
  const source = new SourceTools({ cacheRoot: null, fetch: async () => assert.fail("offline fixture must not fetch") });
  const tools = new ScriptedTools(operation => source.execute(operation));
  const author = new ScriptedProvider(async (request, number) => {
    requests.push(request);
    assert.equal(request.stageId, PE, "only PE is answered by the selected author");
    assert.equal(request.model.id, AUTHOR);
    if (useTool && number === 1) return { text: toolBlock([{ tool: "read_file", path: LOCAL_PATH }], `${FIXTURE}\n`), finishReason: "stop", usage: { inputTokens: 1, outputTokens: 1 } };
    if (useTool) {
      const op = await readJson<ToolOpRecord>(root, toolRoundPaths(author.callIds[0]).op(1));
      assert.ok(op.result?.outputPath);
      assert.ok(request.requestText.includes(await readText(root, op.result.outputPath)), "the follow-up carries the saved, line-numbered local read verbatim");
    }
    return { ...syntheticAnswer(request), text: UNTESTED };
  });
  const reviewer = new ScriptedProvider(request => {
    requests.push(request);
    assert.equal(request.stageId, CR, "only CR is answered by the separately selected reviewer");
    assert.equal(request.model.id, REVIEWER);
    assert.ok(request.requestText.includes(UNTESTED), "the review receives the actual PE delivery without a fabricated pass");
    return { ...syntheticAnswer(request), text: `${UNTESTED}This is a scripted engineering review, not scientific acceptance.\n` };
  });
  const engine = await restart(root, {
    providerFor: modelId => modelId === REVIEWER ? reviewer : author,
    tools, offeredTools: ["read_file"],
  });
  assert.equal((await engine.setRunSettings({ requestLimit, costLimit, timeLimitMs: null, writingReserveRequests: null, writingReserveCost: null, writingReserveTimeMs: null })).rejection, undefined);
  assert.equal((await engine.setStopBoundary(CR)).rejection, undefined);
  return { root, engine, author, reviewer, tools, requests };
}

/** The prompt states the pre-send snapshot verbatim; no extra planning schema is needed. */
async function assertRequests(root: string, requests: ProviderRequest[], limit: number | null): Promise<void> {
  for (const [index, request] of requests.entries()) {
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const snapshot = inventory.budget;
    assert.ok(snapshot);
    assert.equal(inventory.schemaVersion, 1);
    assert.equal(snapshot.schemaVersion, 1);
    assert.equal(snapshot.stageId, request.stageId);
    assert.equal(snapshot.requests.limit, limit);
    assert.equal(snapshot.requests.used, index, "this request is not yet counted in its own pre-send snapshot");
    assert.deepEqual(Object.keys(snapshot.text).sort(), ["remainingBudget", "writingReserve"]);
    assert.equal(snapshot.text.writingReserve, "not set", "no hidden mandatory CR or delivery reserve");
    assert.match(snapshot.text.remainingBudget, /this one not counted/);
    assert.match(snapshot.text.remainingBudget, limit === null ? /^requests: not set/ : new RegExp(`^requests: ${limit - index} of ${limit} remain`));
    // Flow 1.5.0 (F2): the budget block has no figures; they are in the last section This request (request-status), with the call (M287 part B
    // review fix: before, this compared the figure-free block only, so a wrong or stale figure there passed).
    assert.ok(request.requestText.includes(fillCommon("budget")), "the actual request carries the common budget block");
    const status = request.requestText.slice(request.requestText.lastIndexOf("\n## This request\n"));
    const figures = fillCommon("request-status", { callId: request.callId, continues: "", roundsUsed: 0, roundCap: 0, ...snapshot.text }).split("\n").at(-1)!;
    assert.ok(status.startsWith(`\n## This request\n\nCall ${request.callId}.`) && status.includes(`\n\n${figures}`), `the last section states these figures (${status.slice(0, 600)})`);
    assert.match(request.requestText, /This request itself uses one model call/);
    assert.match(request.requestText, /follow-up request.*another call from the same budget/);
    assert.match(request.requestText, /later review requests do/);
    assert.match(request.requestText, /finishing request also costs a model call/);
    assert.doesNotMatch(JSON.stringify(inventory), noSciencePass);
  }
  assert.equal((await readUsage(new FileRunStore(root))).calls.sent, requests.length, "tool entries and saving a delivery are not separately charged model requests");
  assert.deepEqual(await callIdsOnDisk(root), requests.map(request => request.callId).sort(), "no hidden prepared or free follow-up request exists");
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.deepEqual(events.filter(event => event.kind === "rejection" || event.kind === "local_defect"), [], "ordinary incomplete scientific content is not refused");
  assert.doesNotMatch(JSON.stringify(await readState(root)), noSciencePass);
  for (const stageId of [PE, CR] as const) if (await exists(root, `${stageDirectory(stageId)}/delivery.json`)) {
    const delivery = await readDelivery(root, stageId);
    assert.equal(delivery.incomplete, false, "scientific incompleteness is not technical truncation");
    assert.equal(delivery.researchNote.givenSeparately, false, "no mandatory answer fields");
    assert.equal(delivery.issuesAndRevisions.givenSeparately, false);
    assert.doesNotMatch(JSON.stringify(delivery), noSciencePass);
  }
  await assertInvariants(root);
  await assertRequestRecords(root, requests);
}

async function assertSavedTool(root: string, callId: string): Promise<void> {
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(callId).op(1));
  assert.equal(op.status, "result_saved");
  assert.equal(op.result?.outcome, "completed");
  assert.ok(op.result.outputPath);
  const output = await readText(root, op.result.outputPath);
  for (const line of LOCAL_TEXT.trimEnd().split("\n")) assert.ok(output.includes(line), "the real local read preserves each synthetic line");
  assert.equal(op.result.outputSha256, createHash("sha256").update(output).digest("hex"));
  assert.deepEqual(op.history.map(item => item.status), ["prepared", "running", "result_saved"]);
  const rounds = (await readJson<RoundsFile>(root, "run/rounds.json")).byStage[PE]?.answers ?? [];
  assert.equal(rounds.length, 1);
  assert.equal(rounds[0].refunded, null);
}

async function assertHardPause(root: string, view: EngineView, stageId: typeof PE | typeof CR, limit: number): Promise<void> {
  assert.ok(isPause(view, "hard_budget"));
  assert.equal(view.position?.stageId, stageId);
  assert.equal(view.control.requestLimit, limit);
  assert.equal(view.control.roundCap, 8, "remaining supplementary rounds cannot override the hard request budget");
  assert.equal(view.control.auto, false);
  assert.ok(view.openCall);
  for (const relative of [callPaths(view.openCall.callId).meta, callPaths(view.openCall.callId).request, callPaths(view.openCall.callId).inputs])
    assert.equal(await exists(root, relative), false, "hard budget stops before preparing the next request, including wrap-up");
  if (view.machine.kind === "technical_pause") assert.match(view.machine.detail, new RegExp(`requests: ${limit} sent of ${limit}.*No request was prepared`));
}

test("request call planning at a constructed PE boundary: tool follow-up, delivery and a separate CR share the same hard budget (SYNTHETIC / NOT RESEARCH)", async t => {
  const template = await peBoundary(t);

  await t.test("three requests: tool answer, PE delivery, then separately selected CR delivery", async sub => {
    const f = await branch(sub, template, 3, true);
    const pe = await f.engine.advance();
    assert.equal(pe.rejection, undefined);
    assert.equal(pe.view.position?.stageId, CR);
    assert.deepEqual([f.author.count, f.reviewer.count, f.tools.count], [2, 0, 1]);
    const cr = await f.engine.advance();
    assert.equal(cr.rejection, undefined);
    assert.deepEqual(cr.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.deepEqual(f.requests.map(request => request.stageId), [PE, PE, CR]);
    assert.deepEqual([f.author.count, f.reviewer.count, f.tools.count], [2, 1, 1]);
    assert.deepEqual((await readDelivery(f.root, PE)).toolRoundCallIds, [f.author.callIds[0]]);
    assert.equal((await readMeta(f.root, f.reviewer.callIds[0])).modelRole, "reviewer");
    await assertSavedTool(f.root, f.author.callIds[0]);
    await assertRequests(f.root, f.requests, 3);
  });

  await t.test("two requests: the tool and PE delivery consume both; CR is not prepared or silently accepted", async sub => {
    const f = await branch(sub, template, 2, true);
    assert.equal((await f.engine.advance()).view.position?.stageId, CR);
    await assertHardPause(f.root, (await f.engine.advance()).view, CR, 2);
    assert.deepEqual([f.author.count, f.reviewer.count, f.tools.count], [2, 0, 1]);
    assert.equal(await exists(f.root, `${stageDirectory(CR)}/delivery.json`), false);
    await assertSavedTool(f.root, f.author.callIds[0]);
    await assertRequests(f.root, f.requests, 2);
  });

  await t.test("one request: a direct PE delivery succeeds in the current answer, with no free subsequent review", async sub => {
    const f = await branch(sub, template, 1, false);
    const pe = await f.engine.advance();
    assert.equal(pe.rejection, undefined);
    assert.equal(pe.view.position?.stageId, CR);
    assert.equal(await exists(f.root, `${stageDirectory(PE)}/delivery.json`), true);
    assert.equal(f.author.count, 1, "saving the current answer as a delivery does not require another call");
    await assertHardPause(f.root, (await f.engine.advance()).view, CR, 1);
    assert.deepEqual([f.author.count, f.reviewer.count, f.tools.count], [1, 0, 0]);
    assert.equal(await exists(f.root, `${stageDirectory(CR)}/delivery.json`), false);
    await assertRequests(f.root, f.requests, 1);
  });

  await t.test("one request: a necessary tool action is still allowed and saved, but no follow-up or wrap-up can exceed it", async sub => {
    const f = await branch(sub, template, 1, true);
    await assertHardPause(f.root, (await f.engine.advance()).view, PE, 1);
    assert.deepEqual([f.author.count, f.reviewer.count, f.tools.count], [1, 0, 1]);
    assert.deepEqual((await readMeta(f.root, f.author.callIds[0])).offeredTools, ["read_file"]);
    assert.equal(await exists(f.root, `${stageDirectory(PE)}/delivery.json`), false, "a tool-round answer never becomes a delivery");
    await assertSavedTool(f.root, f.author.callIds[0]);
    const reopened = await restart(f.root, { provider: f.author, tools: f.tools, offeredTools: ["read_file"] });
    await assertHardPause(f.root, await reopened.getState(), PE, 1);
    assert.deepEqual([f.author.count, f.tools.count], [1, 1], "reopening does not replay the tool or manufacture a model request");
    await assertRequests(f.root, f.requests, 1);
  });

  await t.test("unset request budget and unknown cost remain honest, non-blocking figures without new fields or refusal", async sub => {
    const f = await branch(sub, template, null, true, 1);
    assert.equal((await f.engine.advance()).view.position?.stageId, CR);
    const reviewed = await f.engine.advance();
    assert.equal(reviewed.rejection, undefined);
    assert.deepEqual(reviewed.view.machine, { kind: "waiting_user", reason: "stop_boundary" });
    assert.deepEqual(f.requests.map(request => request.stageId), [PE, PE, CR]);
    const budget = (await readJson<InputInventory>(f.root, callPaths(f.requests[1].callId).inputs)).budget!;
    assert.equal(budget.cost.limit, 1);
    assert.equal(budget.cost.used, null, "missing declared model prices are not fabricated as zero usage");
    assert.equal(budget.cost.applies, false);
    assert.match(budget.text.remainingBudget, /cost: 1 set but not applied:/);
    assert.doesNotMatch(budget.text.remainingBudget, /cost: .*remain/);
    assert.equal((await readJsonLines<RunEvent>(f.root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
    await assertRequests(f.root, f.requests, null);
  });
});
