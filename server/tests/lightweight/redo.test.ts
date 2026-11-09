// The user's limited redo (implementation plan M10a item 3; charter 4, 6; file-handoff.md section 28): only the stage
// just delivered, only while the next stage has not sent any call. The intent comes first; the delivery moves to
// history/, the research note returns to its version before the delivery, the revision record gets a redo entry,
// the stage's rounds are counted afresh and the position steps back; calls and usage keep counting; a redo of
// Research Contract replaces the anchor when the stage is delivered again. Constructed tasks, scripted answers.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { callPaths } from "../../src/lightweight/calls.js";
import type { DeliveryRecord } from "../../src/lightweight/commit.js";
import { LightweightEngine } from "../../src/lightweight/engine.js";
import type { RunEvent } from "../../src/lightweight/events.js";
import { REDO_INTENT_PATH, type RedoIntent } from "../../src/lightweight/redo.js";
import { REDO_HISTORY_PATH, type RedoHistoryLine } from "../../src/lightweight/redoHistory.js";
import { ANCHOR_PATH } from "../../src/lightweight/researchRecords.js";
import { readRevisionIndex, REVISION_RECORD_PATH } from "../../src/lightweight/revisionRecord.js";
import type { RoundsFile } from "../../src/lightweight/rounds.js";
import { LIGHTWEIGHT_STAGES, stageDirectory, stageIndex, type StageId } from "../../src/lightweight/stages.js";
import { FileRunStore } from "../../src/lightweight/store.js";
import type { ProviderRequest } from "../../src/lightweight/types.js";
import { constructedAnswer, constructedNote } from "./helpers/constructed.js";
import { ScriptedProvider } from "./helpers/scriptedProvider.js";
import { ScriptedTools, structuredAnswer, toolBlock } from "./helpers/scriptedTools.js";
import { assertInvariants, callIdsOnDisk, copyTask, exists, injector, newTask, readJson, readJsonLines, readMeta, readState, readText, restart } from "./helpers/taskFixture.js";

const RC: StageId = "research_target_contract";
const CONFIRMATION: StageId = "idea_confirmation";
const NEXT: StageId = "data_need_check";
const STAGES = LIGHTWEIGHT_STAGES.map(stage => stage.id);
const RC_DIR = stageDirectory(RC);

/** Every stage answers as the constructed run does; Research Contract asks for one tool round on its first pass, then delivers `rcBody`. */
function author(rcBodies: string[]) {
  let rcCalls = 0;
  return new ScriptedProvider((request: ProviderRequest) => {
    if (request.stageId !== RC) return constructedAnswer(request);
    rcCalls++;
    if (rcCalls === 1) return { text: toolBlock([{ tool: "search", query: "earlier results" }]), finishReason: "stop" };
    const body = rcBodies.shift() ?? "Another Research Contract body.\n";
    return { text: structuredAnswer({ body, note: `Research note of ${body}`, issues: [`Issues of ${body}`] }), finishReason: "stop" };
  });
}

/** A task delivered up to Research Contract, waiting at the stop boundary after it (the M10b decision point). */
async function atResearchContract(t: TestContext, rcBodies = ["First Research Contract.\n", "Second Research Contract.\n", "Third Research Contract.\n"]) {
  const { root } = await newTask(t);
  const provider = author(rcBodies);
  const tools = new ScriptedTools();
  const engine = await LightweightEngine.open(root, { provider, tools });
  assert.equal((await engine.setStopBoundary(RC)).rejection, undefined);
  for (let step = 0; step < 20 && !(await readState(root)).position.delivered.includes(RC); step++) assert.equal((await engine.advance()).rejection, undefined);
  assert.deepEqual((await readState(root)).machine, { kind: "waiting_user", reason: "stop_boundary" });
  return { root, provider, tools, engine };
}

test("redo of Research Contract at its stop boundary: history, research note, revision entry, rounds afresh, position back, calls kept", async t => {
  const { root, provider, engine } = await atResearchContract(t);
  const callsBefore = await callIdsOnDisk(root);
  const rounds = await readJson<RoundsFile>(root, "run/rounds.json");
  assert.equal(rounds.byStage[RC]?.answers.length, 1, "the first pass had one tool round");
  const delivered = await readJson<DeliveryRecord>(root, `${RC_DIR}/delivery.json`);
  const anchorBefore = await readText(root, ANCHOR_PATH);
  assert.equal(anchorBefore, "Research note of First Research Contract.\n");

  const refused = await engine.redoStage(CONFIRMATION);
  assert.equal(refused.rejection?.checkId, "operation-input-invalid", "only the stage just delivered can be redone");
  assert.match(refused.rejection!.value, /only the most recently delivered stage/);
  assert.equal((await engine.redoStage("not-a-stage")).rejection?.checkId, "operation-input-invalid");
  assert.equal(await exists(root, REDO_INTENT_PATH), false, "a refused redo writes no intent");

  const result = await engine.redoStage(RC);
  assert.equal(result.rejection, undefined);
  assert.equal(result.redo?.status, "completed", result.redo?.detail);
  const intent = await readJson<RedoIntent>(root, REDO_INTENT_PATH);
  assert.equal(intent.status, "completed");
  const history = intent.historyDirectory;
  assert.match(history, /^history\/redo-08-research_target_contract-/);

  // Position and machine: back at Research Contract, waiting for the user (the boundary is RC itself, so it does not hold now).
  const state = await readState(root);
  assert.deepEqual(state.position, { stageId: RC, delivered: STAGES.slice(0, stageIndex(RC)) });
  assert.deepEqual(state.machine, { kind: "waiting_user", reason: "between_stages" });
  assert.equal(state.openCall, null);
  assert.ok(state.pendingNotes.some(note => note.kind === "redo" && note.text.includes(history)), "the next delivery carries a redo note");

  // The delivery is kept as history, byte for byte.
  assert.equal(await exists(root, RC_DIR), false);
  assert.deepEqual(await readJson<DeliveryRecord>(root, `${history}/${RC_DIR}/delivery.json`), delivered);
  assert.equal(await readText(root, `${history}/${RC_DIR}/body.md`), "First Research Contract.\n");

  // The research note is the version before the delivery; the note of the redo's moment is kept.
  assert.equal(await readText(root, "run/current-research.md"), constructedNote(CONFIRMATION));
  assert.equal(await readText(root, intent.researchNote.keptAtRedo!), "Research note of First Research Contract.\n");
  // The anchor of that delivery is kept aside; no anchor goes with the redo's requests.
  assert.equal(await exists(root, ANCHOR_PATH), false);
  assert.equal(await readText(root, intent.anchor!.keptAs), anchorBefore);

  // The revision record: a redo entry (local record), registered in the index.
  const record = await readText(root, REVISION_RECORD_PATH);
  assert.match(record, /## Redo of stage 08 Research Contract \(research_target_contract\), requested by the user at /);
  assert.ok(record.includes(`${history}/${RC_DIR}/`), "the entry names where the delivery is kept");
  assert.ok((await readRevisionIndex(new FileRunStore(root))).some(entry => entry.key === `entry:redo:${intent.redoId}`));

  // Rounds afresh; the earlier ones kept as redone. Calls kept, and still counted.
  const after = await readJson<RoundsFile>(root, "run/rounds.json");
  assert.deepEqual(after.byStage[RC]?.answers, []);
  assert.equal(after.byStage[RC]?.redone?.[0].answers.length, 1);
  assert.deepEqual(await callIdsOnDisk(root), callsBefore, "no call is removed");
  const [line] = await readJsonLines<RedoHistoryLine>(root, REDO_HISTORY_PATH);
  assert.equal(line.redoId, intent.redoId);
  assert.equal(line.supersededCallIds.length, 2, "the tool round and the delivery of the earlier pass");
  const events = await readJsonLines<RunEvent>(root, "run/events.jsonl");
  assert.equal(events.filter(event => event.kind === "redo" && event.class === "user_action").length, 1);
  await assertInvariants(root);
  // No chain of redos back through the stages: the stage before has a next stage (Research Contract) that has sent calls.
  const chained = await engine.redoStage(CONFIRMATION);
  assert.equal(chained.rejection?.checkId, "operation-input-invalid");
  assert.match(chained.rejection!.value, /the next stage, Research Contract, has sent a call/);
  const sentBefore = provider.count;

  // The stage runs again: its first request offers tools again (0 rounds counted), carries the redo entry and no anchor.
  assert.equal((await engine.advance()).rejection, undefined);
  const redoCalls = provider.requests.slice(sentBefore);
  assert.ok(redoCalls.length >= 1);
  const first = redoCalls[0];
  assert.equal(first.stageId, RC);
  assert.ok(first.requestText.includes("## Redo of stage 08 Research Contract"), "the redo entry goes with the request (level one)");
  assert.ok(!first.requestText.includes("## Anchor research note"), "the earlier delivery's anchor does not go with the redo");
  assert.ok((await readMeta(root, first.callId)).offeredTools!.length > 0, "the rounds were counted afresh, so tools are offered");
  assert.ok(!first.requestText.includes("Previous request of this stage"), "the earlier pass is not the history of this pass");

  // Delivered again: a new anchor, the delivery carries the redo note, and the stage's calls are only the new pass.
  const state2 = await readState(root);
  assert.deepEqual(state2.machine, { kind: "waiting_user", reason: "stop_boundary" }, "the boundary holds again after the stage");
  const redelivered = await readJson<DeliveryRecord>(root, `${RC_DIR}/delivery.json`);
  assert.equal(await readText(root, `${RC_DIR}/body.md`), "Second Research Contract.\n");
  assert.equal(await readText(root, ANCHOR_PATH), "Research note of Second Research Contract.\n", "the anchor follows the delivery after the redo");
  assert.ok(redelivered.localNotes.some(note => note.kind === "redo"));
  assert.ok(redelivered.stageCallIds!.every(callId => !line.supersededCallIds.includes(callId)), "the earlier pass is not listed as this delivery's calls");
  assert.deepEqual(redelivered.toolRoundCallIds, [], "the second pass had no tool round");
  await assertInvariants(root);

  // A second redo is allowed (the next stage still has not sent anything) and keeps its own history.
  const again = await engine.redoStage(RC);
  assert.equal(again.redo?.status, "completed", again.redo?.detail);
  const second = await readJson<RedoIntent>(root, REDO_INTENT_PATH);
  assert.notEqual(second.historyDirectory, history);
  assert.equal(await readText(root, `${second.historyDirectory}/${RC_DIR}/body.md`), "Second Research Contract.\n");
  assert.equal((await readJsonLines<RedoHistoryLine>(root, REDO_HISTORY_PATH)).length, 2);
});

test("redo is refused once the next stage has sent a call; nothing changes", async t => {
  const { root } = await newTask(t);
  // Delivered up to Research Contract with a provider, then the next stage goes to a manual author (its call is handed over).
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  for (let step = 0; step <= stageIndex(RC); step++) await engine.advance();
  assert.equal((await readState(root)).position.stageId, NEXT);
  const manual = await restart(root);
  assert.equal((await manual.advance()).rejection, undefined);
  const waiting = await readState(root);
  assert.deepEqual(waiting.machine, { kind: "executing", activity: "awaiting_manual" });
  const before = await readText(root, "run/state.json");
  const refused = await manual.redoStage(RC);
  assert.equal(refused.rejection?.checkId, "operation-input-invalid");
  assert.match(refused.rejection!.value, /the next stage, Data-Need Check, has sent a call/);
  assert.equal(await readText(root, "run/state.json"), before);
  assert.equal(await exists(root, REDO_INTENT_PATH), false);
  assert.ok(await exists(root, `${RC_DIR}/delivery.json`));
});

// M10a review, batch 4 (finding idx 19): the precondition's allowing branch had no test. A next stage whose only call is
// prepared (the user stopped before the send check) or was withheld before it left the engine (stopped after the check,
// before the hand-over: no_response_confirmed with notSent) has sent nothing: the redo is allowed, and that call is
// superseded and never sent. Before: a precondition that counted such a call as sent passed every test.
for (const form of ["prepared", "withheld"] as const) {
  test(`M10a review: a redo is allowed while the next stage's only call is ${form === "prepared" ? "prepared (stopped before the send check)" : "withheld before it left the engine (no_response_confirmed, notSent)"}; that call is superseded and never sent, after a restart as well (before: no test of the allowing branch)`, async t => {
    const { root } = await newTask(t);
    const [first, second] = STAGES;
    const provider = new ScriptedProvider(request => constructedAnswer(request));
    const holder: { engine?: LightweightEngine; armed: boolean } = { armed: false };
    // prepared: stop at the first write of the next stage's call record (before the send check). withheld: stop at the
    // write that marks it sent (after the send check, before the hand-over), as inFlight.test.ts does.
    const hook = injector(null, async relative => {
      if (!holder.armed || !/^calls\/[^/]+\/meta\.json$/.test(relative)) return;
      if (form === "withheld" && !(await readText(root, relative).catch(() => "")).includes("\"status\": \"prepared\"")) return;
      holder.armed = false;
      await holder.engine!.stop();
    });
    const engine = holder.engine = await LightweightEngine.open(root, { provider, store: { beforeWrite: hook.hook } });
    assert.equal((await engine.setStopBoundary(first)).rejection, undefined);
    assert.equal((await engine.advance()).rejection, undefined);
    assert.equal((await engine.setStopBoundary(null)).rejection, undefined);
    holder.armed = true;
    const stopped = await engine.advance();
    assert.deepEqual(stopped.view.machine, { kind: "waiting_user", reason: "user_stopped" });
    const held = stopped.view.openCall!.callId;
    const meta = await readMeta(root, held);
    assert.equal(meta.stageId, second);
    if (form === "prepared") assert.equal(meta.status, "prepared");
    else assert.deepEqual([meta.status, meta.notSent, meta.confirmedFailure?.kind], ["no_response_confirmed", true, "withheld"]);
    const sentBefore = provider.count;
    assert.equal(sentBefore, 1, "only stage 01 was sent");

    const done = await engine.redoStage(first);
    assert.equal(done.rejection, undefined, done.rejection?.value);
    assert.equal(done.redo?.status, "completed", done.redo?.detail);
    const intent = await readJson<RedoIntent>(root, REDO_INTENT_PATH);
    assert.ok(intent.supersededCallIds.includes(held), "the next stage's call that never left the engine is superseded");
    const [line] = await readJsonLines<RedoHistoryLine>(root, REDO_HISTORY_PATH);
    assert.ok(line.supersededCallIds.includes(held));
    const state = await readState(root);
    assert.deepEqual(state.position, { stageId: first, delivered: [] });
    assert.equal(state.openCall, null);
    await assertInvariants(root);

    // After a restart the call is still as it was; resuming delivers stage 01 again with a new call, never this one.
    const reopened = await restart(root, { provider });
    assert.equal((await readMeta(root, held)).status, meta.status);
    assert.equal((await reopened.setStopBoundary(first)).rejection, undefined);
    const resumed = await reopened.resume();
    assert.equal(resumed.rejection, undefined);
    assert.deepEqual((await readState(root)).position.delivered, [first], "delivered again after the redo");
    assert.ok(!provider.callIds.includes(held), "the superseded call is never sent");
    assert.equal(provider.count, sentBefore + 1, "one new call: stage 01 again");
    assert.equal((await readMeta(root, held)).status, meta.status, "and it stays as it was");
    await assertInvariants(root);
  });
}

test("redo of a stage that gave no research note of its own restores the note it carried; a redo in a technical pause is refused", async t => {
  const { root } = await newTask(t);
  const generation: StageId = "idea_generation"; // stage 5: the constructed answer gives no research note
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  for (let step = 0; step <= stageIndex(generation); step++) await engine.advance();
  assert.equal((await readState(root)).position.delivered.at(-1), generation);
  const carried = await readText(root, `${stageDirectory(generation)}/research-note.md`);
  assert.equal(carried, constructedNote("literature_survey"));
  // The user edits the note after the delivery: the redo keeps that version and restores the note in effect before the delivery.
  assert.equal((await engine.editFile({ path: "run/current-research.md", content: "The user's own note.\n" })).rejection, undefined);
  const done = await engine.redoStage(generation);
  assert.equal(done.redo?.status, "completed", done.redo?.detail);
  assert.equal(await readText(root, "run/current-research.md"), carried);
  const intent = await readJson<RedoIntent>(root, REDO_INTENT_PATH);
  assert.equal(await readText(root, intent.researchNote.keptAtRedo!), "The user's own note.\n");
  assert.equal(intent.anchor, null, "no anchor outside Research Contract");

  // A technical pause: the redo waits for one of its exits.
  await engine.advance();
  const state = await readState(root);
  await new FileRunStore(root).writeState({ ...state, machine: { kind: "technical_pause", cause: "storage_io", detail: "test", saved: [], exits: ["retry", "continue_with_limitation"] } });
  const refused = await engine.redoStage(generation);
  assert.equal(refused.rejection?.checkId, "operation-input-invalid");
  assert.match(refused.rejection!.value, /technical pause/);
});

// M10a review, batch 2 (findings idx 4 and idx 14): the restore of the research note was recorded in run/edits.jsonl
// before the point of no return, so a redo rolled back left a restore that never took effect (its version file moved back
// out of history/), and the next redo of the stage numbered its own restore one higher.
test("M10a review: a redo rolled back before its revision entry leaves no restore record; the next redo records one restore, version 2, whose version file exists (before: a dangling v2 and a v3)", async t => {
  const { root } = await newTask(t);
  const generation: StageId = "idea_generation"; // the constructed answer gives no research note of its own
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  for (let step = 0; step <= stageIndex(generation); step++) await engine.advance();
  const restores = async () => (await readJsonLines<{ kind: string; version: number; versionPath: string }>(root, "run/edits.jsonl")).filter(record => record.kind === "redo_restore");
  const stopped = await LightweightEngine.open(root, { provider, hooks: { beforeRedoStep: step => { if (step === 5) throw new Error("injected failure before step 5"); } } });
  const rolledBack = await stopped.redoStage(generation);
  assert.equal(rolledBack.redo?.status, "rolled_back", rolledBack.redo?.detail);
  assert.deepEqual(await restores(), [], "nothing of the rolled-back redo is recorded as a version");
  const done = await engine.redoStage(generation);
  assert.equal(done.redo?.status, "completed", done.redo?.detail);
  const recorded = await restores();
  assert.deepEqual(recorded.map(record => record.version), [2], "one restore, the first change of the note after the stage before");
  assert.ok(await exists(root, recorded[0].versionPath), recorded[0].versionPath);
});

// M10a review, batch 2 (finding idx 7): a reading-version directory made again after the redo moved the earlier one to
// history/ (a PDF job that ran meanwhile) no longer makes the redo's completion or its rollback fail or leave the earlier
// reading version behind: it goes to history/ as a late copy, and the earlier one comes back on a rollback.
test("M10a review: a reading-version directory made again after the redo's move goes to history/ on completion and on rollback (before: storage_io at every completion; a rollback left the earlier reading version in history/)", async t => {
  const { root: template } = await newTask(t);
  const first = LIGHTWEIGHT_STAGES[0].id;
  const presentations = "presentations/01-reference_intake";
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(template, { provider });
  await engine.setStopBoundary(first);
  await engine.advance();
  const store = new FileRunStore(template);
  await store.writeJson(`${presentations}/status.json`, { made: "by the delivery's compile" });
  const late = { made: "by a job that ran after the redo's move" };
  const makeLate = (root: string) => async (step: number) => { if (step === 3) await new FileRunStore(root).writeJson(`${presentations}/status.json`, late); };

  const completing = await copyTask(t, { root: template });
  const pending = await LightweightEngine.open(completing, { provider, hooks: { beforeRedoStep: async step => { await makeLate(completing)(step); if (step === 6) throw new Error("injected failure before step 6"); } } });
  assert.equal((await pending.redoStage(first)).redo?.status, "pending");
  const next = await restart(completing, { provider });
  assert.equal((await next.advance()).rejection, undefined);
  const completed = await readJson<RedoIntent>(completing, REDO_INTENT_PATH);
  assert.equal(completed.status, "completed", JSON.stringify((await readState(completing)).machine));
  assert.deepEqual(await readJson(completing, `${completed.historyDirectory}/${presentations}/status.json`), { made: "by the delivery's compile" });
  assert.deepEqual(await readJson(completing, `${completed.historyDirectory}/${presentations}-late-2/status.json`), late);

  const rolling = await copyTask(t, { root: template });
  const stopped = await LightweightEngine.open(rolling, { provider, hooks: { beforeRedoStep: async step => { await makeLate(rolling)(step); if (step === 5) throw new Error("injected failure before step 5"); } } });
  assert.equal((await stopped.redoStage(first)).redo?.status, "rolled_back");
  const intent = await readJson<RedoIntent>(rolling, REDO_INTENT_PATH);
  assert.deepEqual(await readJson(rolling, `${presentations}/status.json`), { made: "by the delivery's compile" }, "the earlier reading version is back");
  assert.deepEqual(await readJson(rolling, `${intent.historyDirectory}/${presentations}-late-2/status.json`), late, "the late copy is kept in history/");
  assert.ok(await exists(rolling, `${stageDirectory(first)}/delivery.json`));
});

test("redo of the Final Report after flow_complete steps back to it; the calls of the earlier pass stay counted toward the request budget", async t => {
  const { root } = await newTask(t);
  const provider = new ScriptedProvider(request => constructedAnswer(request));
  const engine = await LightweightEngine.open(root, { provider });
  await engine.setAuto(true);
  await engine.runAuto(40);
  assert.deepEqual((await readState(root)).machine, { kind: "flow_complete" });
  const sent = provider.count;
  const earlierFinal = provider.requests.at(-1)!.callId;
  // A budget of exactly the requests sent so far: if the redo stopped counting the earlier pass, one more request would go out.
  assert.equal((await engine.setRequestLimit(sent)).rejection, undefined);
  const done = await engine.redoStage("final_report");
  assert.equal(done.redo?.status, "completed", done.redo?.detail);
  const state = await readState(root);
  assert.equal(state.position.stageId, "final_report");
  assert.equal(state.position.delivered.length, 24);
  const paused = (await engine.advance()).view;
  assert.equal(paused.machine.kind === "technical_pause" && paused.machine.cause, "hard_budget", JSON.stringify(paused.machine));
  assert.equal(provider.count, sent, "nothing more was sent: the earlier Final Report call still counts");
  // M12a part B (decision D16): the budget is checked before the request is composed, so no call is prepared at the pause.
  assert.equal(await exists(root, callPaths((await readState(root)).openCall!.callId).meta), false);
  assert.equal((await engine.executeExit("adjust_budget", { requestLimit: sent + 1 })).rejection, undefined);
  assert.equal(provider.count, sent + 1);
  assert.ok(provider.requests.at(-1)!.requestText.includes(`requests: 1 of ${sent + 1} remain (${sent} requests sent so far in this task`), "the request states the adjusted budget");
  assert.deepEqual((await readState(root)).machine, { kind: "flow_complete" });
  assert.equal((await readMeta(root, provider.requests.at(-1)!.callId)).stageId, "final_report");
  assert.ok(await exists(root, callPaths(earlierFinal).answer), "the earlier call stays in calls/");
});

// M10a review, batch 3 (finding: run/redo-history.jsonl and run/edits.jsonl were appended without a sync, while the
// completed intent and the authoritative file written after them are synced; after a power loss the intent could say
// completed with the redo-history line lost, and the earlier pass counted again as the stage's current one, or an
// edited file stand without its record and be registered later as a change made outside the application).
test("M10a review: the redo-history line and every edits record are forced to disk before the steps that rely on them (before: appended without a sync)", async t => {
  const { promises: fs } = await import("node:fs");
  const path = await import("node:path");
  const { root } = await newTask(t);
  const engine = await LightweightEngine.open(root, { provider: new ScriptedProvider(request => constructedAnswer(request)) });
  await engine.advance();
  // Every append through a file handle, and whether that handle was synced after it (the store's appends go through handles).
  const probe = await fs.open(path.join(root, "run", ".append-probe"), "w");
  const prototype = Object.getPrototypeOf(probe) as { appendFile: (...args: unknown[]) => Promise<void>; sync: () => Promise<void> };
  await probe.close();
  await fs.rm(path.join(root, "run", ".append-probe"));
  const appended: { text: string; synced: boolean }[] = [];
  const open = new WeakMap<object, { text: string; synced: boolean }>();
  const { appendFile, sync } = prototype;
  prototype.appendFile = async function (this: object, ...args: unknown[]) {
    const entry = { text: String(args[0]), synced: false };
    appended.push(entry);
    open.set(this, entry);
    return appendFile.apply(this, args);
  };
  prototype.sync = async function (this: object) {
    await sync.apply(this);
    const entry = open.get(this);
    if (entry) entry.synced = true;
  };
  t.after(() => { prototype.appendFile = appendFile; prototype.sync = sync; });
  assert.equal((await engine.editFile({ path: `${stageDirectory(STAGES[0])}/body.md`, content: "Edited before the redo.\n" })).edit?.kind, "saved");
  assert.equal((await engine.redoStage(STAGES[0])).redo?.status, "completed");
  prototype.appendFile = appendFile;
  prototype.sync = sync;
  // The records of run/edits.jsonl (run/edits-applied.jsonl lines have no scope; they are written again by the next check when lost).
  const edits = appended.filter(entry => entry.text.includes("\"editId\"") && entry.text.includes("\"scope\""));
  const history = appended.filter(entry => entry.text.includes("\"supersededCallIds\""));
  assert.deepEqual(edits.map(entry => (JSON.parse(entry.text) as { kind: string }).kind), ["original", "edit", "redo_restore"]);
  assert.equal(history.length, 1);
  for (const entry of [...edits, ...history]) assert.equal(entry.synced, true, `synced before the append is done: ${entry.text.slice(0, 80)}`);
  assert.deepEqual((await readJsonLines<{ editId: string }>(root, "run/edits.jsonl")).length, 3);
});
