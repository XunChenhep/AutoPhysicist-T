// The user goal record while the run works (implementation plan M10a item 1; charter 9.3, 5): an addition by the user
// goes, with the whole record, with every later request (level one), also the next request of a stage in the middle of
// its tool rounds; a file the user adds during the run is provided by the three material levels: in full at level two
// where the flow definition names the task's source files (Source stages 01-03), otherwise listed by path at level
// three for the read tools. Constructed tasks and scripted answers; nothing here judges content.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { callPaths, type InputInventory } from "../../src/lightweight/calls.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import { createLinkedRun } from "../../src/lightweight/linkedRun.js";
import { USER_GOAL_PATH } from "../../src/lightweight/researchRecords.js";
import { LightweightTasks } from "../../src/lightweight/service/tasks.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import { LIGHTWEIGHT_STAGES } from "../../src/lightweight/stages.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, toolBlock } from "./helpers/scriptedTools.js";
import { assertRequestRecords, newTask, readBytes, readJson, readState, restart, snapshotChanges, snapshotTree } from "./helpers/taskFixture.js";

const [FIRST, SECOND, THIRD, FOURTH, FIFTH] = LIGHTWEIGHT_STAGES.map(stage => stage.id);

const DRAFT_DEFAULT = "seek an independent scientific addition with journal-submission potential; complete an honest, reviewable draft; actual contribution and suitability remain to be assessed; explicit reproduction or verification aims take precedence";

test("the new contribution-seeking default and an explicit specialized-journal goal keep their distinct origins in complete requests across reopen", async t => {
  for (const scenario of [
    { name: "default graph goal", focus: "SYNTHETIC GRAPH: compare supplied record conventions; no research result.", potential: undefined },
    { name: "explicit warehouse goal", focus: "SYNTHETIC WAREHOUSE: inspect supplied inventory conventions; no research result.", potential: "specialized journal" },
    { name: "explicit recurrence reproduction", focus: "SYNTHETIC RECURRENCE: reproduce the stated recurrence only; do not replace this explicit aim with an independent-contribution search.", potential: "reproduction report only" },
  ]) await t.test(scenario.name, async t => {
    const { root } = await newTask(t, { userGoal: { focusOrExclusions: scenario.focus, submissionPotential: scenario.potential } });
    const goal = await readBytes(root, USER_GOAL_PATH), meta = await readBytes(root, "run/user-goal.json");
    const saved = JSON.parse(meta.toString("utf8")) as { submissionPotential: string; submissionPotentialDefaulted: boolean };
    assert.equal(saved.submissionPotential, scenario.potential ?? DRAFT_DEFAULT);
    assert.equal(saved.submissionPotentialDefaulted, scenario.potential === undefined);
    assert.equal(goal.toString("utf8").includes("(not given by the user; the default is recorded)"), scenario.potential === undefined);
    assert.ok(goal.toString("utf8").includes(scenario.potential ?? DRAFT_DEFAULT));
    const provider = new ScriptedProvider(constructedAnswer);
    let engine = await LightweightEngine.open(root, { provider });
    assert.equal((await engine.advance()).rejection, undefined);
    engine = await restart(root, { provider });
    assert.equal(provider.count, 1, "reopening starts no request and changes no goal");
    assert.equal((await engine.advance()).rejection, undefined);
    for (const request of provider.requests) {
      assert.ok(request.requestText.includes(`## User goal record (${USER_GOAL_PATH})\n\n${goal.toString("utf8")}`));
      const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
      const input = inventory.entries.find(entry => entry.role === "user_goal")!;
      assert.deepEqual([input.level, input.delivery, input.range?.start, input.range?.end, input.bytes], [1, "provided", 0, goal.length, goal.length]);
    }
    assert.deepEqual(await readBytes(root, USER_GOAL_PATH), goal);
    assert.deepEqual(await readBytes(root, "run/user-goal.json"), meta);
    await assertRequestRecords(root, provider.requests);
  });
});

test("the previous honest-draft default remains its own original level-one record after reopen under contribution-seeking defaults", async t => {
  const { root } = await newTask(t);
  const store = new FileRunStore(root);
  const oldDefault = "complete, honest, reviewable paper draft; submission potential to be assessed";
  const current = (await readBytes(root, USER_GOAL_PATH)).toString("utf8");
  assert.equal(current.split(DRAFT_DEFAULT).length, 2);
  await store.writeText(USER_GOAL_PATH, current.replace(DRAFT_DEFAULT, oldDefault));
  const oldMeta = await readJson<Record<string, unknown>>(root, "run/user-goal.json");
  await store.writeJson("run/user-goal.json", { ...oldMeta, submissionPotential: oldDefault, submissionPotentialDefaulted: true });
  const goal = await readBytes(root, USER_GOAL_PATH), meta = await readBytes(root, "run/user-goal.json");
  const provider = new ScriptedProvider(constructedAnswer);
  const engine = await restart(root, { provider });
  assert.equal(provider.count, 0, "reading a historical default neither rewrites it nor starts research");
  assert.equal((await engine.advance()).rejection, undefined);
  assert.ok(provider.requests[0].requestText.includes(goal.toString("utf8")));
  assert.ok(provider.requests[0].requestText.includes(`${oldDefault} (not given by the user; the default is recorded)`));
  const marker = `## User goal record (${USER_GOAL_PATH})\n\n`;
  const start = provider.requests[0].requestText.indexOf(marker);
  assert.ok(start >= 0);
  assert.equal(provider.requests[0].requestText.slice(start + marker.length, start + marker.length + goal.length), goal.toString("utf8"),
    "the actual current goal slot contains the complete old bytes, not the new default; independent edit-history material is not this slot");
  assert.deepEqual(await readBytes(root, USER_GOAL_PATH), goal);
  assert.deepEqual(await readBytes(root, "run/user-goal.json"), meta);
  await assertRequestRecords(root, provider.requests);
});

test("a persisted historical specialized-journal default is not reinterpreted by reopen or a linked run under the new definition", async t => {
  const { root, tasksRoot } = await newTask(t, { userGoal: { focusOrExclusions: "SYNTHETIC WAREHOUSE: historical goal preservation only, not research." } });
  // Construct only an old goal representation in this disposable fixture; no old repository/task is opened or changed.
  const store = new FileRunStore(root), current = (await readBytes(root, USER_GOAL_PATH)).toString("utf8");
  assert.equal(current.split(DRAFT_DEFAULT).length, 2);
  await store.writeText(USER_GOAL_PATH, current.replace(DRAFT_DEFAULT, "specialized journal"));
  const oldMeta = await readJson<Record<string, unknown>>(root, "run/user-goal.json");
  await store.writeJson("run/user-goal.json", { ...oldMeta, submissionPotential: "specialized journal", submissionPotentialDefaulted: true });
  const goal = await readBytes(root, USER_GOAL_PATH), meta = await readBytes(root, "run/user-goal.json");
  const sourceAuthor = new ScriptedProvider(constructedAnswer);
  const source = await restart(root, { provider: sourceAuthor });
  assert.equal(sourceAuthor.count, 0);
  assert.equal((await source.advance()).rejection, undefined);
  assert.ok(sourceAuthor.requests[0].requestText.includes(goal.toString("utf8")));
  assert.deepEqual(await readBytes(root, USER_GOAL_PATH), goal);
  assert.deepEqual(await readBytes(root, "run/user-goal.json"), meta);
  const before = await snapshotTree(root);
  const linked = await createLinkedRun(root, { boundaryStageId: FIRST }, {
    tasksRoot, originStore: new FileRunStore(root, { beforeWrite: () => { throw new Error("historical goal source is read-only"); } }),
  });
  assert.ok(!("problems" in linked));
  assert.deepEqual(snapshotChanges(before, await snapshotTree(root)), [], "linking preserves the entire finite fixture origin");
  const linkedRoot = path.join(tasksRoot, linked.taskId), linkedGoal = await readBytes(linkedRoot, USER_GOAL_PATH);
  assert.deepEqual(linkedGoal.subarray(0, goal.length), goal, "the historical default record is copied, not replaced by the new default");
  const linkedMeta = await readJson<{ submissionPotential: string; submissionPotentialDefaulted: boolean }>(linkedRoot, "run/user-goal.json");
  assert.deepEqual([linkedMeta.submissionPotential, linkedMeta.submissionPotentialDefaulted], ["specialized journal", true]);
  const author = new ScriptedProvider(constructedAnswer);
  const branch = await restart(linkedRoot, { provider: author });
  assert.equal(author.count, 0);
  assert.equal((await branch.advance()).rejection, undefined);
  assert.equal(author.requests[0].stageId, SECOND);
  assert.ok(author.requests[0].requestText.includes(linkedGoal.toString("utf8")));
  assert.ok(author.requests[0].requestText.includes("specialized journal (not given by the user; the default is recorded)"));
  assert.ok(!author.requests[0].requestText.includes(DRAFT_DEFAULT));
  assert.deepEqual(await readBytes(root, USER_GOAL_PATH), goal);
  assert.deepEqual(await readBytes(root, "run/user-goal.json"), meta);
  assert.deepEqual(await readBytes(linkedRoot, USER_GOAL_PATH), linkedGoal);
  await assertRequestRecords(linkedRoot, author.requests);
});

test("an addition to the user goal record goes with every later request, also the next request of a stage between its tool rounds", async t => {
  const { root } = await newTask(t, { userGoal: { focusOrExclusions: "Stay with the source's model." } });
  const holder: { engine?: LightweightEngine } = {};
  let firstCalls = 0;
  const provider = new ScriptedProvider((request: ProviderRequest) => {
    if (request.stageId === FIRST && ++firstCalls === 1) return { text: toolBlock([{ tool: "list_files", path: "." }]), finishReason: "stop" };
    return constructedAnswer(request);
  });
  // The user adds to the goal while the stage's tool round runs: the stage's next request carries it.
  const tools = new ScriptedTools(async operation => {
    assert.equal((await holder.engine!.appendUserGoal("Addition made while a tool ran.")).rejection, undefined);
    return { outcome: "completed", summary: `listed for entry ${operation.position}`, output: "(listing)" };
  });
  const engine = holder.engine = await LightweightEngine.open(root, { provider, tools });
  assert.equal((await engine.appendUserGoal("First addition, before any request.")).rejection, undefined);
  await engine.advance();
  await engine.advance();
  await engine.advance();
  assert.equal((await engine.appendUserGoal("Second addition, after stage three.")).rejection, undefined);
  await engine.advance();
  await engine.advance();
  const requests = provider.requests;
  assert.deepEqual(requests.map(request => request.stageId), [FIRST, FIRST, SECOND, THIRD, FOURTH, FIFTH]);
  for (const [index, request] of requests.entries()) {
    assert.ok(request.requestText.includes("Stay with the source's model."), `request ${index + 1} carries the goal given at creation`);
    assert.ok(request.requestText.includes("First addition, before any request."), `request ${index + 1} carries the first addition`);
    assert.equal(request.requestText.includes("Addition made while a tool ran."), index >= 1, `request ${index + 1}: the addition made during the tool round goes from the next request on`);
    assert.equal(request.requestText.includes("Second addition, after stage three."), index >= 4, `request ${index + 1}: the second addition goes from the next request on`);
    // The inventory: the whole record at level one, as a byte range from its start.
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const goal = inventory.entries.find(entry => entry.role === "user_goal")!;
    assert.equal(goal.level, 1);
    assert.equal(goal.delivery, "provided");
    assert.equal(goal.range?.start, 0);
    assert.equal(goal.range?.end, goal.bytes);
  }
  const record = (await readBytes(root, USER_GOAL_PATH)).toString("utf8");
  assert.equal(record.split("## Addition by the user (").length - 1, 3, "three additions, in time order, nothing edited");
});

test("explicit neutral graph criteria and a conflicting user addition remain separate, complete level-one instructions at08 and15 across reopen, not an engine resolution", async t => {
  const original = "SYNTHETIC GRAPH: caller source instruction G-17, supplied at creation. Keep 17 vertices and maximum discrepancy 0.0125; these numbers are caller-provided fixture criteria, not a scientific result.";
  const addition = "SYNTHETIC GRAPH: caller addition G-29, supplied before the new Research Contract request. Keep 29 vertices and maximum discrepancy 0.02. This conflicts with G-17; preserve both instructions for clarification, without claiming an approved replacement or a resolved conflict.";
  const { root } = await newTask(t, { userGoal: { focusOrExclusions: original } });
  const initialGoal = await readBytes(root, USER_GOAL_PATH);
  const initialMeta = await readBytes(root, "run/user-goal.json");
  const provider = new ScriptedProvider(constructedAnswer);
  let engine = await LightweightEngine.open(root, { provider });
  await engine.setStopBoundary("idea_confirmation");
  for (let step = 0; step < 7; step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.equal((await engine.appendUserGoal(addition)).rejection, undefined);
  const wholeGoal = await readBytes(root, USER_GOAL_PATH);
  assert.deepEqual(wholeGoal.subarray(0, initialGoal.length), initialGoal, "the source instruction is not replaced");
  assert.deepEqual(await readBytes(root, "run/user-goal.json"), initialMeta, "the original goal metadata is not reinterpreted");
  await engine.setStopBoundary("derivation_execution");
  engine = await restart(root, { provider });
  assert.equal(provider.count, 7, "reopening starts no request");
  for (let step = 0; step < 7; step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  await engine.setStopBoundary("derivation_review");
  engine = await restart(root, { provider });
  assert.equal(provider.count, 14, "a second reopen starts no request or retry");
  assert.equal((await engine.advance()).rejection, undefined);
  const selected = ["research_target_contract", "derivation_review"].map(stageId => provider.requests.find(request => request.stageId === stageId)!);
  for (const request of selected) {
    assert.ok(request, "the requested stage was actually sent");
    assert.ok(request.requestText.includes(wholeGoal.toString("utf8")), `${request.stageId}: the complete goal, not an extracted numerical summary`);
    assert.ok(request.requestText.includes(original));
    assert.ok(request.requestText.includes(addition), "caller-provided numbers and provenance remain verbatim");
    assert.ok(request.requestText.indexOf(original) < request.requestText.indexOf(addition), "the two sources retain their order");
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const goal = inventory.entries.find(entry => entry.role === "user_goal")!;
    assert.deepEqual([goal.level, goal.delivery, goal.range?.start, goal.range?.end, goal.bytes], [1, "provided", 0, wholeGoal.length, wholeGoal.length]);
    const evidence = process.env.LW_PROMPT_EVIDENCE;
    if (evidence) {
      await fs.mkdir(evidence, { recursive: true });
      await fs.writeFile(path.join(evidence, `constraint-graph-${request.stageId}-${request.callId}.md`), request.requestText, { flag: "wx" });
      await fs.writeFile(path.join(evidence, `constraint-graph-${request.stageId}-${request.callId}.inputs.json`), JSON.stringify(inventory, null, 2), { flag: "wx" });
    }
  }
  assert.equal((await readBytes(root, USER_GOAL_PATH)).toString("utf8").split("## Addition by the user (").length - 1, 1);
  assert.deepEqual(await readBytes(root, USER_GOAL_PATH), wholeGoal, "scripted deliveries do not rewrite or resolve either user instruction");
  assert.deepEqual((await readState(root)).position.delivered, LIGHTWEIGHT_STAGES.slice(0, 15).map(stage => stage.id));
  await assertRequestRecords(root, selected);
});

test("a file the user adds during the run: level two in full in a Source stage, listed by path at level three after them", async t => {
  const { tasksRoot, root } = await newTask(t);
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.advance(); // Reference Intake
  const tasks = new LightweightTasks(tasksRoot);
  const added = await tasks.addFile(path.basename(root), { fileName: "extra-notes.txt", mediaType: "text/plain", contentBase64: Buffer.from("Notes the user added during the run.\n").toString("base64") });
  if ("rejection" in added) assert.fail(`the upload was refused: ${added.rejection.message}`);
  const addedPath: string = added.path;
  await engine.advance(); // Source Resolution / Source Digest: task sources are level two
  await engine.advance(); // Source Formula Ledger: level two as well
  await engine.advance(); // Literature Survey: level three, by path
  const byStage = new Map(provider.requests.map(request => [request.stageId, request]));
  for (const stageId of [SECOND, THIRD]) {
    const request = byStage.get(stageId)!;
    const inventory = await readJson<InputInventory>(root, callPaths(request.callId).inputs);
    const entry = inventory.entries.find(item => item.path === addedPath)!;
    assert.deepEqual([entry.role, entry.level, entry.delivery], ["user_file", 2, "provided"], `${stageId}: level two, complete`);
    assert.ok(request.requestText.includes("Notes the user added during the run."), `${stageId}: the text is in the request`);
    assert.ok(request.requestText.includes('User-provided file "extra-notes.txt", added '), `${stageId}: labelled as the user's file with its time`);
  }
  const survey = byStage.get(FOURTH)!;
  const inventory = await readJson<InputInventory>(root, callPaths(survey.callId).inputs);
  const entry = inventory.entries.find(item => item.path === addedPath)!;
  assert.deepEqual([entry.role, entry.level, entry.delivery], ["user_file", 3, "path_only"], "level three, by path, for the read tools");
  assert.ok(!survey.requestText.includes("Notes the user added during the run."));
  assert.ok(survey.requestText.includes(addedPath), "listed by its path");
  assert.equal(byStage.get(FIRST)!.requestText.includes(addedPath), false, "the request before the file was added does not name it");
});
